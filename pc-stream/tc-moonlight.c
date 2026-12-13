/*
 * tc-moonlight: TesFlix's PC game streaming helper, a Moonlight client built on
 * moonlight-common-c (GPL-3.0). This file is GPL-3.0 too.
 *
 *   tc-moonlight params
 *       JSON line: {"launch":"&corever=1"}, the part of Sunshine's /launch and
 *       /resume query that belongs to this protocol core
 *       (LiGetLaunchUrlQueryParameters), so the server always asks for what
 *       this build can speak.
 *   tc-moonlight stream <host> <appversion> <gfeversion> <rtsp_url> <codec_support>
 *                       <width> <height> <fps> <kbps> <h264|h265>
 *       The server has already started the game (/launch or /resume). appversion,
 *       gfeversion and codec_support (ServerCodecModeSupport) come from
 *       Sunshine's serverinfo; rtsp_url is the launch answer's sessionUrl0. The
 *       input key and IV that went to Sunshine as rikey/rikeyid come in the
 *       environment as TC_RIKEY and TC_RIIV (32 hex characters each), so they
 *       don't show in the process list.
 *
 * Stream mode speaks exactly tc-chiaki's framing (ps/), so the server's
 * relay and the car's player are the same for both.
 * stdout: frames of [type u8][length u32 big-endian][payload]
 *   1 video  [flags u8: 1 = frames were lost][H.264/HEVC access unit, Annex B,
 *            with its parameter sets on keyframes]
 *   2 audio  one Opus packet (stereo, 48 kHz)
 *   3 event  JSON: {"t":"video","codec":"h264","width":1920,"height":1080,"fps":60}
 *                  {"t":"audio","channels":2,"rate":48000,"frame":240}
 *                  {"t":"connected"} {"t":"rumble","l":0,"r":0} {"t":"net","poor":true}
 *                  {"t":"quit","error":true,"reason":"..."}
 *                  {"t":"svc","rttMs":2,"rttVarMs":1,"assembleMs":1.2,"heldMs":0.1,"heldFrames":0}
 *                  every 2 s while pictures come (see svc_report)
 * stdin, same framing:
 *   1 pad    Moonlight controller state, little-endian, 16 bytes:
 *            buttons u32 (Limelight.h *_FLAG bits), lt u8, rt u8, lx ly rx ry i16
 *            (y up is positive, as XInput). The server translates the car's
 *            PlayStation-layout pad into this.
 *   2 cmd    "idr" | "stop"
 *   3 key    Windows virtual-key code u16 LE, down u8 (1 down, 0 up), modifiers u8
 *            (Limelight.h MODIFIER_* bits)
 *   4 text   UTF-8 text to type (the phone's keyboard)
 *   5 mouse  absolute position: x y width height, i16 LE (x, y in a width x height picture)
 *   6 move   relative mouse movement: dx dy, i16 LE
 *   7 button down u8 (1 down, 0 up), button u8 (1 left, 2 middle, 3 right)
 *   8 scroll vertical, horizontal, i16 LE (120 = one notch; up and right are positive)
 * Logs go to stderr.
 */
#include <Limelight.h>

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdint.h>
#include <unistd.h>
#include <pthread.h>

#ifndef MLC_COMMIT
#define MLC_COMMIT "unknown"
#endif

static pthread_mutex_t out_mu = PTHREAD_MUTEX_INITIALIZER;
static pthread_mutex_t st_mu = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t st_cond = PTHREAD_COND_INITIALIZER;
static volatile bool connected = false, quit_ = false, quit_sent = false;

// ---- output ----

static void emit(uint8_t type, const uint8_t *a, size_t an, const uint8_t *b, size_t bn)
{
	uint8_t head[5];
	uint32_t len = (uint32_t)(an + bn);
	head[0] = type;
	head[1] = len >> 24; head[2] = len >> 16; head[3] = len >> 8; head[4] = len;
	pthread_mutex_lock(&out_mu);
	if(fwrite(head, 1, 5, stdout) != 5 || (an && fwrite(a, 1, an, stdout) != an) || (bn && fwrite(b, 1, bn, stdout) != bn))
	{
		pthread_mutex_unlock(&out_mu);
		_exit(0); // TesFlix went away
	}
	fflush(stdout);
	pthread_mutex_unlock(&out_mu);
}

static void emit_json(const char *json) { emit(3, (const uint8_t *)json, strlen(json), NULL, 0); }

static void finish(void)
{
	pthread_mutex_lock(&st_mu);
	quit_ = true;
	pthread_cond_broadcast(&st_cond);
	pthread_mutex_unlock(&st_mu);
}

// One quit event per run (a failed stage is followed by LiStartConnection failing).
static void emit_quit(bool error, const char *reason)
{
	char j[512];
	pthread_mutex_lock(&st_mu);
	bool first = !quit_sent;
	quit_sent = true;
	pthread_mutex_unlock(&st_mu);
	if(!first)
		return;
	snprintf(j, sizeof(j), "{\"t\":\"quit\",\"error\":%s,\"reason\":\"%s\"}", error ? "true" : "false", reason);
	emit_json(j);
}

// ---- video ----

static uint8_t *vbuf = NULL;
static size_t vcap = 0;
static int last_frame = -1;

// The way to the PC, for the session's log (TesFlix's relay.js keeps it; numbers only): the round trip
// moonlight-common-c measures on its control connection (ENet's own estimate, and how much it varies),
// and over the last 2 s the average time a picture took from its first packet to whole (assembleMs)
// and from whole to handed to us (heldMs), and the pictures waiting in its queue as we take one.
static uint64_t svc_at = 0, asm_us = 0, held_us = 0;
static unsigned svc_n = 0;

static void svc_report(PDECODE_UNIT du)
{
	uint64_t now = LiGetMicroseconds();
	if(du->enqueueTimeUs >= du->receiveTimeUs)
		asm_us += du->enqueueTimeUs - du->receiveTimeUs;
	if(now >= du->enqueueTimeUs)
		held_us += now - du->enqueueTimeUs;
	svc_n++;
	if(!svc_at)
		svc_at = now;
	if(now - svc_at < 2000000)
		return;
	char j[200];
	uint32_t rtt = 0, var = 0;
	int n = snprintf(j, sizeof(j), "{\"t\":\"svc\"");
	if(LiGetEstimatedRttInfo(&rtt, &var))
		n += snprintf(j + n, sizeof(j) - n, ",\"rttMs\":%u,\"rttVarMs\":%u", rtt, var);
	snprintf(j + n, sizeof(j) - n, ",\"assembleMs\":%.1f,\"heldMs\":%.1f,\"heldFrames\":%d}",
		asm_us / 1000.0 / svc_n, held_us / 1000.0 / svc_n, LiGetPendingVideoFrames());
	emit_json(j);
	svc_at = now; asm_us = 0; held_us = 0; svc_n = 0;
}

static int dr_setup(int videoFormat, int width, int height, int redrawRate, void *context, int drFlags)
{
	(void)context; (void)drFlags;
	char j[200];
	snprintf(j, sizeof(j), "{\"t\":\"video\",\"codec\":\"%s\",\"width\":%d,\"height\":%d,\"fps\":%d}",
		(videoFormat & VIDEO_FORMAT_MASK_H265) ? "h265" : (videoFormat & VIDEO_FORMAT_MASK_AV1) ? "av1" : "h264", width, height, redrawRate);
	emit_json(j);
	return 0;
}

// Called on moonlight-common-c's decoder thread, one whole frame at a time. The
// buffers are already Annex B (start codes included); on keyframes the VPS/SPS/PPS
// come first as their own buffers, so joining them gives one access unit.
static int dr_submit(PDECODE_UNIT du)
{
	size_t need = (size_t)du->fullLength;
	if(need > vcap)
	{
		uint8_t *n = realloc(vbuf, need);
		if(!n)
			return DR_NEED_IDR;
		vbuf = n;
		vcap = need;
	}
	size_t off = 0;
	for(PLENTRY e = du->bufferList; e; e = e->next)
	{
		if(off + (size_t)e->length > vcap)
			return DR_NEED_IDR;
		memcpy(vbuf + off, e->data, (size_t)e->length);
		off += (size_t)e->length;
	}
	uint8_t flags = (last_frame >= 0 && du->frameNumber != last_frame + 1) ? 1 : 0;
	last_frame = du->frameNumber;
	svc_report(du);
	emit(1, &flags, 1, vbuf, off);
	return DR_OK;
}

// ---- audio ----

static int ar_init(int audioConfiguration, const POPUS_MULTISTREAM_CONFIGURATION opus, void *context, int arFlags)
{
	(void)audioConfiguration; (void)context; (void)arFlags;
	char j[160];
	// Stereo is one coupled Opus stream: plain Opus packets the car's AudioDecoder takes as they are.
	if(opus->streams != 1)
		fprintf(stderr, "[W] %d Opus streams: the car can only play one\n", opus->streams);
	snprintf(j, sizeof(j), "{\"t\":\"audio\",\"channels\":%d,\"rate\":%d,\"frame\":%d}", opus->channelCount, opus->sampleRate, opus->samplesPerFrame);
	emit_json(j);
	return 0;
}

static void ar_sample(char *data, int len)
{
	if(data && len > 0) // (NULL = a lost packet, for decoders that conceal; the car's player covers gaps itself)
		emit(2, (const uint8_t *)data, (size_t)len, NULL, 0);
}

// ---- connection ----

static void cl_log(const char *format, ...)
{
	va_list ap;
	va_start(ap, format);
	vfprintf(stderr, format, ap);
	va_end(ap);
}

static void cl_stage_failed(int stage, int errorCode)
{
	char ports[128] = { 0 }, reason[300];
	unsigned flags = LiGetPortFlagsFromStage(stage);
	if(flags)
		LiStringifyPortFlags(flags, ", ", ports, sizeof(ports));
	snprintf(reason, sizeof(reason), "%s failed (%d)%s%s", LiGetStageName(stage), errorCode, ports[0] ? ". Ports: " : "", ports);
	fprintf(stderr, "[E] %s\n", reason);
	emit_quit(true, reason);
}

// A stop that came before LiStartConnection began would be forgotten (it clears
// the interrupt flag): check again at every stage.
static void cl_stage_starting(int stage)
{
	(void)stage;
	if(quit_)
		LiInterruptConnection();
}

static void cl_started(void)
{
	connected = true;
	emit_json("{\"t\":\"connected\"}");
}

static void cl_terminated(int errorCode)
{
	char reason[200];
	bool error = true;
	switch(errorCode)
	{
		case ML_ERROR_GRACEFUL_TERMINATION: error = false; snprintf(reason, sizeof(reason), "ended on the PC"); break;
		case ML_ERROR_NO_VIDEO_TRAFFIC: snprintf(reason, sizeof(reason), "no video arrived from the PC (UDP 47998-48000 blocked?)"); break;
		case ML_ERROR_NO_VIDEO_FRAME: snprintf(reason, sizeof(reason), "the PC sent no picture"); break;
		case ML_ERROR_UNEXPECTED_EARLY_TERMINATION: snprintf(reason, sizeof(reason), "the PC ended the stream right away"); break;
		case ML_ERROR_PROTECTED_CONTENT: snprintf(reason, sizeof(reason), "the PC is showing protected content"); break;
		default: snprintf(reason, sizeof(reason), "connection lost (%d)", errorCode); break;
	}
	emit_quit(error, reason); // the connection threads stop in main, not here (that would deadlock)
	finish();
}

static void cl_rumble(unsigned short controller, unsigned short low, unsigned short high)
{
	if(controller != 0)
		return;
	char j[64];
	snprintf(j, sizeof(j), "{\"t\":\"rumble\",\"l\":%u,\"r\":%u}", low >> 8, high >> 8);
	emit_json(j);
}

static void cl_status(int status)
{
	emit_json(status == CONN_STATUS_POOR ? "{\"t\":\"net\",\"poor\":true}" : "{\"t\":\"net\",\"poor\":false}");
}

// ---- input ----

static int read_full(uint8_t *buf, size_t n)
{
	size_t got = 0;
	while(got < n)
	{
		ssize_t r = read(0, buf + got, n - got);
		if(r <= 0)
			return -1;
		got += (size_t)r;
	}
	return 0;
}

static void *input_thread(void *arg)
{
	(void)arg;
	uint8_t head[5], body[512];
	for(;;)
	{
		if(read_full(head, 5) != 0)
			break; // TesFlix closed our input: stop
		uint32_t len = ((uint32_t)head[1] << 24) | ((uint32_t)head[2] << 16) | ((uint32_t)head[3] << 8) | head[4];
		if(len > sizeof(body) - 1)
			break;
		if(len && read_full(body, len) != 0)
			break;
		if(!connected)
		{
			if(head[0] == 2 && len == 4 && memcmp(body, "stop", 4) == 0)
				break;
			continue; // no stream yet: input has nowhere to go
		}
		if(head[0] == 1 && len >= 16)
		{
			int buttons = (int)((uint32_t)body[0] | (uint32_t)body[1] << 8 | (uint32_t)body[2] << 16 | (uint32_t)body[3] << 24);
			LiSendMultiControllerEvent(0, 0x1, buttons, body[4], body[5],
				(short)(body[6] | body[7] << 8), (short)(body[8] | body[9] << 8),
				(short)(body[10] | body[11] << 8), (short)(body[12] | body[13] << 8));
		}
		else if(head[0] == 3 && len >= 4)
		{
			short vk = (short)(body[0] | body[1] << 8);
			LiSendKeyboardEvent((short)(0x8000 | (vk & 0xFF)), body[2] ? KEY_ACTION_DOWN : KEY_ACTION_UP, (char)body[3]);
		}
		else if(head[0] == 4 && len > 0)
			LiSendUtf8TextEvent((const char *)body, len);
		else if(head[0] == 5 && len >= 8)
			LiSendMousePositionEvent((short)(body[0] | body[1] << 8), (short)(body[2] | body[3] << 8),
				(short)(body[4] | body[5] << 8), (short)(body[6] | body[7] << 8));
		else if(head[0] == 6 && len >= 4)
			LiSendMouseMoveEvent((short)(body[0] | body[1] << 8), (short)(body[2] | body[3] << 8));
		else if(head[0] == 7 && len >= 2 && body[1] >= 1 && body[1] <= 3)
			LiSendMouseButtonEvent(body[0] ? BUTTON_ACTION_PRESS : BUTTON_ACTION_RELEASE, body[1]);
		else if(head[0] == 8 && len >= 4)
		{
			short v = (short)(body[0] | body[1] << 8), h = (short)(body[2] | body[3] << 8);
			if(v)
				LiSendHighResScrollEvent(v);
			if(h)
				LiSendHighResHScrollEvent(h);
		}
		else if(head[0] == 2)
		{
			body[len] = 0;
			if(strcmp((char *)body, "idr") == 0)
				LiRequestIdrFrame();
			else if(strcmp((char *)body, "stop") == 0)
				break;
		}
	}
	if(!connected)
		LiInterruptConnection(); // still connecting: give up
	finish();
	return NULL;
}

static int hex16(const char *hex, char out[16])
{
	if(!hex || strlen(hex) != 32)
		return -1;
	for(int i = 0; i < 16; i++)
	{
		unsigned v;
		if(sscanf(hex + 2 * i, "%2x", &v) != 1)
			return -1;
		out[i] = (char)v;
	}
	return 0;
}

static int cmd_stream(char **a)
{
	SERVER_INFORMATION si;
	LiInitializeServerInformation(&si);
	si.address = a[0];
	si.serverInfoAppVersion = a[1];
	si.serverInfoGfeVersion = a[2];
	si.rtspSessionUrl = a[3];
	si.serverCodecModeSupport = atoi(a[4]);

	STREAM_CONFIGURATION sc;
	LiInitializeStreamConfiguration(&sc);
	sc.width = atoi(a[5]);
	sc.height = atoi(a[6]);
	sc.fps = atoi(a[7]);
	sc.bitrate = atoi(a[8]);
	sc.packetSize = 1392; // as moonlight-qt
	sc.streamingRemotely = STREAM_CFG_LOCAL; // the server only streams from home-network addresses
	sc.audioConfiguration = AUDIO_CONFIGURATION_STEREO;
	sc.supportedVideoFormats = VIDEO_FORMAT_H264 | (strcmp(a[9], "h265") == 0 ? VIDEO_FORMAT_H265 : 0);
	sc.clientRefreshRateX100 = sc.fps * 100;
	sc.colorSpace = COLORSPACE_REC_709;
	sc.colorRange = COLOR_RANGE_LIMITED;
	sc.encryptionFlags = ENCFLG_AUDIO; // input is always encrypted; video encryption costs the PC for nothing on a home network
	if(hex16(getenv("TC_RIKEY"), sc.remoteInputAesKey) != 0 || hex16(getenv("TC_RIIV"), sc.remoteInputAesIv) != 0)
	{
		fprintf(stderr, "TC_RIKEY / TC_RIIV missing or not 32 hex characters\n");
		return 2;
	}
	if(sc.width <= 0 || sc.height <= 0 || sc.fps <= 0 || sc.bitrate <= 0)
	{
		fprintf(stderr, "bad mode\n");
		return 2;
	}

	DECODER_RENDERER_CALLBACKS dr;
	LiInitializeVideoCallbacks(&dr);
	dr.setup = dr_setup;
	dr.submitDecodeUnit = dr_submit;
	dr.capabilities = 0; // the library's own decoder thread calls us, so a slow car never stalls the receive thread

	AUDIO_RENDERER_CALLBACKS ar;
	LiInitializeAudioCallbacks(&ar);
	ar.init = ar_init;
	ar.decodeAndPlaySample = ar_sample;

	CONNECTION_LISTENER_CALLBACKS cl;
	LiInitializeConnectionCallbacks(&cl);
	cl.stageStarting = cl_stage_starting;
	cl.stageFailed = cl_stage_failed;
	cl.connectionStarted = cl_started;
	cl.connectionTerminated = cl_terminated;
	cl.logMessage = cl_log;
	cl.rumble = cl_rumble;
	cl.connectionStatusUpdate = cl_status;

	pthread_t in;
	pthread_create(&in, NULL, input_thread, NULL);
	pthread_detach(in);

	int err = LiStartConnection(&si, &sc, &cl, &dr, &ar, NULL, 0, NULL, 0);
	if(err != 0)
	{
		char reason[64];
		snprintf(reason, sizeof(reason), "couldn't connect (%d)", err);
		emit_quit(true, quit_ ? "stopped" : reason);
		return 1;
	}
	// One controller. Xbox-style unless the car holds a PlayStation pad (TC_PAD=ps): then the
	// PC is told so, and makes a PlayStation pad through ViGEmBus (games show its buttons,
	// and the touchpad click is its own button).
	const char *pad = getenv("TC_PAD");
	bool ps = pad && strcmp(pad, "ps") == 0;
	LiSendControllerArrivalEvent(0, 0x1, ps ? LI_CTYPE_PS : LI_CTYPE_XBOX,
		A_FLAG | B_FLAG | X_FLAG | Y_FLAG | UP_FLAG | DOWN_FLAG | LEFT_FLAG | RIGHT_FLAG | LB_FLAG | RB_FLAG |
		PLAY_FLAG | BACK_FLAG | LS_CLK_FLAG | RS_CLK_FLAG | SPECIAL_FLAG | (ps ? TOUCHPAD_FLAG : 0),
		LI_CCAP_ANALOG_TRIGGERS | LI_CCAP_RUMBLE);

	pthread_mutex_lock(&st_mu);
	while(!quit_)
		pthread_cond_wait(&st_cond, &st_mu);
	pthread_mutex_unlock(&st_mu);
	LiStopConnection();
	emit_quit(false, "stopped");
	return 0;
}

int main(int argc, char **argv)
{
	setvbuf(stdout, NULL, _IOFBF, 1 << 20);
	if(argc == 2 && strcmp(argv[1], "params") == 0)
	{
		printf("{\"launch\":\"%s\",\"core\":\"%s\"}\n", LiGetLaunchUrlQueryParameters(), MLC_COMMIT);
		fflush(stdout);
		return 0;
	}
	if(argc == 12 && strcmp(argv[1], "stream") == 0)
		return cmd_stream(argv + 2);
	fprintf(stderr, "usage: tc-moonlight params | stream <host> <appversion> <gfeversion> <rtsp_url> <codec_support> <width> <height> <fps> <kbps> <h264|h265>\n");
	return 2;
}
