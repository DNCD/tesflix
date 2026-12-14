/*
 * tc-chiaki: TesFlix's PlayStation Remote Play helper, built on libchiaki
 * (chiaki-ng, AGPL-3.0). This file is AGPL-3.0 too.
 *
 *   tc-chiaki discover <ip> [<ip>...]            JSON line per console that answers (2 s)
 *   tc-chiaki wake <ip> <regist_key_hex> <ps5>   wake from rest mode
 *   tc-chiaki register <ip> <account_b64> <pin> <ps5>
 *                                                link with the 8-digit Link Device code; JSON
 *   tc-chiaki stream <ip> <ps5> <regist_key_hex> <rp_key_hex> <account_b64>
 *                    <720|1080> <30|60> <kbps> <h264|h265>
 *
 * Stream mode, stdout: frames of [type u8][length u32 big-endian][payload]
 *   1 video  [flags u8: 1 = frames were lost, 2 = recovered][H.264/HEVC access unit, Annex B]
 *   2 audio  one Opus packet
 *   3 event  JSON: {"t":"connected"} {"t":"audio",...} {"t":"rumble","l":0,"r":0}
 *                  {"t":"quit","reason":"...","error":true} {"t":"nickname","name":"..."}
 *                  {"t":"svc","lostPct":0.4,"kbps":14800} every 2 s while pictures come (see video_cb)
 * stdin, same framing:
 *   1 pad    buttons u32, l2 u8, r2 u8, lx ly rx ry i16 (little-endian), 16 bytes
 *   2 cmd    "idr" | "home" | "rest" | "stop"
 * Logs go to stderr.
 */
#include <chiaki/common.h>
#include <chiaki/log.h>
#include <chiaki/session.h>
#include <chiaki/regist.h>
#include <chiaki/discovery.h>
#include <chiaki/controller.h>
#include <chiaki/base64.h>
#include <chiaki/remote/holepunch.h>
#include <chiaki/time.h>

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdbool.h>
#include <stdint.h>
#include <unistd.h>
#include <pthread.h>
#include <time.h>
#include <arpa/inet.h>
#include <netdb.h>

static ChiakiLog log_;
static pthread_mutex_t out_mu = PTHREAD_MUTEX_INITIALIZER;

static void log_cb(ChiakiLogLevel level, const char *msg, void *user)
{
	(void)user;
	const char *l = level == CHIAKI_LOG_ERROR ? "E" : level == CHIAKI_LOG_WARNING ? "W" : level == CHIAKI_LOG_INFO ? "I" : "D";
	fprintf(stderr, "[%s] %s\n", l, msg);
}

// ---- small helpers ----

static int hex_decode(const char *hex, uint8_t *out, size_t out_size)
{
	size_t n = strlen(hex);
	if(n != out_size * 2)
		return -1;
	for(size_t i = 0; i < out_size; i++)
	{
		unsigned v;
		if(sscanf(hex + 2 * i, "%2x", &v) != 1)
			return -1;
		out[i] = (uint8_t)v;
	}
	return 0;
}

static void hex_encode(const uint8_t *in, size_t n, char *out)
{
	for(size_t i = 0; i < n; i++)
		sprintf(out + 2 * i, "%02x", in[i]);
	out[2 * n] = 0;
}

// JSON string escaping for the few strings we print.
static void json_str(FILE *f, const char *s)
{
	fputc('"', f);
	for(; s && *s; s++)
	{
		unsigned char c = (unsigned char)*s;
		if(c == '"' || c == '\\') { fputc('\\', f); fputc(c, f); }
		else if(c < 0x20) fprintf(f, "\\u%04x", c);
		else fputc(c, f);
	}
	fputc('"', f);
}

static int account_id(const char *b64, uint8_t out[CHIAKI_PSN_ACCOUNT_ID_SIZE])
{
	size_t sz = CHIAKI_PSN_ACCOUNT_ID_SIZE;
	if(chiaki_base64_decode(b64, strlen(b64), out, &sz) != CHIAKI_ERR_SUCCESS || sz != CHIAKI_PSN_ACCOUNT_ID_SIZE)
		return -1;
	return 0;
}

// ---- discover ----

static pthread_mutex_t disc_mu = PTHREAD_MUTEX_INITIALIZER;
static char seen[64][64];
static int seen_n = 0;

static void discovery_cb(ChiakiDiscoveryHost *host, void *user)
{
	(void)user;
	pthread_mutex_lock(&disc_mu);
	for(int i = 0; i < seen_n; i++)
		if(host->host_addr && strcmp(seen[i], host->host_addr) == 0) { pthread_mutex_unlock(&disc_mu); return; }
	if(seen_n < 64 && host->host_addr)
		snprintf(seen[seen_n++], sizeof(seen[0]), "%s", host->host_addr);
	printf("{\"ip\":");
	json_str(stdout, host->host_addr);
	printf(",\"state\":");
	json_str(stdout, host->state == CHIAKI_DISCOVERY_HOST_STATE_READY ? "ready" : host->state == CHIAKI_DISCOVERY_HOST_STATE_STANDBY ? "standby" : "unknown");
	printf(",\"ps5\":%s,\"name\":", chiaki_discovery_host_is_ps5(host) ? "true" : "false");
	json_str(stdout, host->host_name);
	printf(",\"id\":");
	json_str(stdout, host->host_id);
	printf(",\"type\":");
	json_str(stdout, host->host_type);
	printf(",\"version\":");
	json_str(stdout, host->system_version);
	printf(",\"app\":");
	json_str(stdout, host->running_app_name);
	printf("}\n");
	fflush(stdout);
	pthread_mutex_unlock(&disc_mu);
}

static int cmd_discover(int argc, char **argv)
{
	ChiakiDiscovery discovery;
	if(chiaki_discovery_init(&discovery, &log_, AF_INET) != CHIAKI_ERR_SUCCESS)
		return 1;
	ChiakiDiscoveryThread thread;
	if(chiaki_discovery_thread_start(&thread, &discovery, discovery_cb, NULL) != CHIAKI_ERR_SUCCESS)
		return 1;
	ChiakiDiscoveryPacket packet;
	for(int round = 0; round < 2; round++) // UDP: ask twice
	{
		for(int i = 0; i < argc; i++)
		{
			struct sockaddr_in addr = { 0 };
			addr.sin_family = AF_INET;
			if(inet_pton(AF_INET, argv[i], &addr.sin_addr) != 1)
				continue;
			memset(&packet, 0, sizeof(packet));
			packet.cmd = CHIAKI_DISCOVERY_CMD_SRCH;
			packet.protocol_version = CHIAKI_DISCOVERY_PROTOCOL_VERSION_PS5;
			addr.sin_port = htons(CHIAKI_DISCOVERY_PORT_PS5);
			chiaki_discovery_send(&discovery, &packet, (struct sockaddr *)&addr, sizeof(addr));
			packet.protocol_version = CHIAKI_DISCOVERY_PROTOCOL_VERSION_PS4;
			addr.sin_port = htons(CHIAKI_DISCOVERY_PORT_PS4);
			chiaki_discovery_send(&discovery, &packet, (struct sockaddr *)&addr, sizeof(addr));
		}
		usleep(argc > 8 ? 400000 : 150000);
	}
	sleep(2);
	chiaki_discovery_thread_stop(&thread);
	chiaki_discovery_fini(&discovery);
	return 0;
}

// ---- wake ----

static int cmd_wake(char *ip, char *regist_hex, bool ps5)
{
	uint8_t key[CHIAKI_SESSION_AUTH_SIZE];
	if(hex_decode(regist_hex, key, sizeof(key)) != 0)
		return 2;
	char str[CHIAKI_SESSION_AUTH_SIZE + 1] = { 0 };
	memcpy(str, key, CHIAKI_SESSION_AUTH_SIZE);
	uint64_t credential = strtoull(str, NULL, 16); // the regist key is hex text, padded with zeros
	ChiakiErrorCode err = chiaki_discovery_wakeup(&log_, NULL, ip, credential, ps5);
	printf("{\"ok\":%s}\n", err == CHIAKI_ERR_SUCCESS ? "true" : "false");
	return err == CHIAKI_ERR_SUCCESS ? 0 : 1;
}

// ---- register ----

static pthread_mutex_t reg_mu = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t reg_cond = PTHREAD_COND_INITIALIZER;
static bool reg_done = false;
static ChiakiRegistEventType reg_result;
static ChiakiRegisteredHost reg_host;

static void regist_cb(ChiakiRegistEvent *event, void *user)
{
	(void)user;
	pthread_mutex_lock(&reg_mu);
	reg_result = event->type;
	if(event->type == CHIAKI_REGIST_EVENT_TYPE_FINISHED_SUCCESS && event->registered_host)
		reg_host = *event->registered_host;
	reg_done = true;
	pthread_cond_signal(&reg_cond);
	pthread_mutex_unlock(&reg_mu);
}

static int cmd_register(char *ip, char *account_b64, char *pin, bool ps5)
{
	ChiakiRegistInfo info;
	memset(&info, 0, sizeof(info));
	info.target = ps5 ? CHIAKI_TARGET_PS5_1 : CHIAKI_TARGET_PS4_10;
	info.host = ip;
	info.broadcast = false;
	info.psn_online_id = NULL;
	if(account_id(account_b64, info.psn_account_id) != 0)
	{
		printf("{\"ok\":false,\"error\":\"bad account id\"}\n");
		return 2;
	}
	info.pin = (uint32_t)strtoul(pin, NULL, 10);
	info.console_pin = 0;
	info.holepunch_info = NULL;
	info.rudp = NULL;

	ChiakiRegist regist;
	if(chiaki_regist_start(&regist, &log_, &info, regist_cb, NULL) != CHIAKI_ERR_SUCCESS)
	{
		printf("{\"ok\":false,\"error\":\"couldn't start\"}\n");
		return 1;
	}
	struct timespec until;
	clock_gettime(CLOCK_REALTIME, &until);
	until.tv_sec += 30;
	pthread_mutex_lock(&reg_mu);
	while(!reg_done)
		if(pthread_cond_timedwait(&reg_cond, &reg_mu, &until) != 0)
			break;
	bool ok = reg_done && reg_result == CHIAKI_REGIST_EVENT_TYPE_FINISHED_SUCCESS;
	pthread_mutex_unlock(&reg_mu);
	if(!reg_done)
		chiaki_regist_stop(&regist);
	chiaki_regist_fini(&regist);

	if(!ok)
	{
		printf("{\"ok\":false,\"error\":%s}\n", reg_done ? "\"refused\"" : "\"timeout\"");
		return 1;
	}
	char regist_hex[CHIAKI_SESSION_AUTH_SIZE * 2 + 1], rp_hex[sizeof(reg_host.rp_key) * 2 + 1], mac[13];
	hex_encode((uint8_t *)reg_host.rp_regist_key, CHIAKI_SESSION_AUTH_SIZE, regist_hex);
	hex_encode(reg_host.rp_key, sizeof(reg_host.rp_key), rp_hex);
	hex_encode(reg_host.server_mac, sizeof(reg_host.server_mac), mac);
	char nick[sizeof(reg_host.server_nickname) + 1] = { 0 };
	memcpy(nick, reg_host.server_nickname, sizeof(reg_host.server_nickname));
	printf("{\"ok\":true,\"regist_key\":\"%s\",\"rp_key\":\"%s\",\"rp_key_type\":%u,\"mac\":\"%s\",\"ps5\":%s,\"name\":",
		regist_hex, rp_hex, reg_host.rp_key_type, mac, chiaki_target_is_ps5(reg_host.target) ? "true" : "false");
	json_str(stdout, nick);
	printf("}\n");
	return 0;
}

// ---- through PSN ----
// A console anywhere, reached through Sony: the account's token (in TC_PSN_TOKEN, never in the
// arguments) and the console's id from Sony's list. Sony introduces the two sides, both send to
// each other at once to open a connection, and the console is linked over it with no code.

static void (*psn_say)(const char *step) = NULL;
static void psn_step(const char *step)
{
	fprintf(stderr, "[psn] %s\n", step);
	if(psn_say)
		psn_say(step);
}

/* The first (control) connection to the console. NULL when it couldn't be opened. */
static ChiakiHolepunchSession psn_connect(const char *duid_hex, bool ps5)
{
	const char *token = getenv("TC_PSN_TOKEN");
	uint8_t duid[32];
	if(!token || !*token || strlen(duid_hex) != 64 || hex_decode(duid_hex, duid, sizeof(duid)) != 0)
	{
		psn_step("bad token or console id");
		return NULL;
	}
	ChiakiHolepunchSession hs = chiaki_holepunch_session_init(token, &log_);
	if(!hs)
	{
		psn_step("couldn't begin");
		return NULL;
	}
	if(getenv("TC_PSN_GUESS"))
		chiaki_holepunch_session_force_port_guessing(hs, true);
	ChiakiErrorCode err = chiaki_holepunch_upnp_discover(hs);
	psn_step(err == CHIAKI_ERR_SUCCESS ? "looked for a router that opens ports" : "no router that opens ports");
	const char *at = "asking Sony for a session";
	psn_step(at);
	err = chiaki_holepunch_session_create(hs);
	if(err == CHIAKI_ERR_SUCCESS)
	{
		at = "making our offer";
		err = holepunch_session_create_offer(hs);
	}
	if(err == CHIAKI_ERR_SUCCESS)
	{
		at = "asking the console";
		psn_step(at);
		err = chiaki_holepunch_session_start(hs, duid, ps5 ? CHIAKI_HOLEPUNCH_CONSOLE_TYPE_PS5 : CHIAKI_HOLEPUNCH_CONSOLE_TYPE_PS4);
	}
	if(err == CHIAKI_ERR_SUCCESS)
	{
		at = "opening the first connection";
		psn_step(at);
		err = chiaki_holepunch_session_punch_hole(hs, CHIAKI_HOLEPUNCH_PORT_TYPE_CTRL);
	}
	if(err != CHIAKI_ERR_SUCCESS)
	{
		char m[200];
		snprintf(m, sizeof(m), "failed at: %s (%s)", at, chiaki_error_string(err));
		psn_step(m);
		chiaki_holepunch_session_fini(hs);
		return NULL;
	}
	psn_step("first connection open");
	return hs;
}

static bool psn_linked = false, psn_ended = false;
static ChiakiQuitReason psn_reason = CHIAKI_QUIT_REASON_NONE;

static void psn_link_cb(ChiakiEvent *event, void *user)
{
	(void)user;
	pthread_mutex_lock(&reg_mu);
	if(event->type == CHIAKI_EVENT_REGIST)
	{
		reg_host = event->host;
		psn_linked = true;
	}
	else if(event->type == CHIAKI_EVENT_QUIT)
	{
		psn_reason = event->quit.reason;
		psn_ended = true;
		pthread_cond_signal(&reg_cond);
	}
	pthread_mutex_unlock(&reg_mu);
}

/* Link a console through PSN and print its keys, as `register` does for one at home. */
static int cmd_psnlink(char *duid_hex, bool ps5, char *account_b64)
{
	ChiakiConnectInfo ci;
	memset(&ci, 0, sizeof(ci));
	ci.ps5 = ps5;
	if(account_id(account_b64, ci.psn_account_id) != 0)
	{
		printf("{\"ok\":false,\"error\":\"bad account id\"}\n");
		return 2;
	}
	ChiakiHolepunchSession hs = psn_connect(duid_hex, ps5);
	if(!hs)
	{
		printf("{\"ok\":false,\"error\":\"no connection\"}\n");
		return 1;
	}
	ci.holepunch_session = hs;
	ci.auto_regist = true; // (link, then stop: no game)
	chiaki_connect_video_profile_preset(&ci.video_profile, CHIAKI_VIDEO_RESOLUTION_PRESET_720p, CHIAKI_VIDEO_FPS_PRESET_30);
	ci.packet_loss_max = 0.05;
	ChiakiSession session;
	ChiakiErrorCode err = chiaki_session_init(&session, &ci, &log_); // (the session owns the connection from here)
	if(err != CHIAKI_ERR_SUCCESS)
	{
		printf("{\"ok\":false,\"error\":\"session\"}\n");
		return 1;
	}
	chiaki_session_set_event_cb(&session, psn_link_cb, NULL);
	psn_step("linking");
	if(chiaki_session_start(&session) != CHIAKI_ERR_SUCCESS)
	{
		chiaki_session_fini(&session);
		printf("{\"ok\":false,\"error\":\"session\"}\n");
		return 1;
	}
	struct timespec until;
	clock_gettime(CLOCK_REALTIME, &until);
	until.tv_sec += 45;
	pthread_mutex_lock(&reg_mu);
	while(!psn_ended)
		if(pthread_cond_timedwait(&reg_cond, &reg_mu, &until) != 0)
			break;
	bool ok = psn_linked;
	bool ended = psn_ended;
	pthread_mutex_unlock(&reg_mu);
	if(!ended)
		chiaki_session_stop(&session);
	chiaki_session_join(&session);
	chiaki_session_fini(&session);
	if(!ok)
	{
		printf("{\"ok\":false,\"error\":\"%s\"}\n", ended ? chiaki_quit_reason_string(psn_reason) : "timeout");
		return 1;
	}
	char regist_hex[CHIAKI_SESSION_AUTH_SIZE * 2 + 1], rp_hex[sizeof(reg_host.rp_key) * 2 + 1], mac[13];
	hex_encode((uint8_t *)reg_host.rp_regist_key, CHIAKI_SESSION_AUTH_SIZE, regist_hex);
	hex_encode(reg_host.rp_key, sizeof(reg_host.rp_key), rp_hex);
	hex_encode(reg_host.server_mac, sizeof(reg_host.server_mac), mac);
	char nick[sizeof(reg_host.server_nickname) + 1] = { 0 };
	memcpy(nick, reg_host.server_nickname, sizeof(reg_host.server_nickname));
	printf("{\"ok\":true,\"regist_key\":\"%s\",\"rp_key\":\"%s\",\"rp_key_type\":%u,\"mac\":\"%s\",\"ps5\":%s,\"name\":",
		regist_hex, rp_hex, reg_host.rp_key_type, mac, chiaki_target_is_ps5(reg_host.target) ? "true" : "false");
	json_str(stdout, nick);
	printf("}\n");
	return 0;
}

// ---- stream ----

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
		exit(0); // TesFlix went away
	}
	fflush(stdout);
	pthread_mutex_unlock(&out_mu);
}

static void emit_json(const char *json) { emit(3, (const uint8_t *)json, strlen(json), NULL, 0); }

// The way to the console, for the session's log (TesFlix's relay.js keeps it; numbers only): the share of
// packets lost, as libchiaki's congestion control last counted it (averaged over the pictures of 2 s), and the
// rate it last measured. No round trip: libchiaki measures one only before the stream (Senkusha, not built in
// here), and the console's own figure comes in a message it writes to its verbose log only.
static uint64_t svc_at = 0;
static double svc_loss = 0;
static unsigned svc_n = 0;

static bool video_cb(uint8_t *buf, size_t buf_size, int32_t frames_lost, bool frame_recovered, void *user)
{
	ChiakiSession *session = user;
	if(session)
	{
		uint64_t now = chiaki_time_now_monotonic_ms();
		svc_loss += session->stream_connection.congestion_control.packet_loss; // (a figure another thread writes: read as it stands)
		svc_n++;
		if(!svc_at)
			svc_at = now;
		if(now - svc_at >= 2000)
		{
			char j[120];
			snprintf(j, sizeof(j), "{\"t\":\"svc\",\"lostPct\":%.1f,\"kbps\":%.0f}", svc_loss * 100.0 / svc_n, session->stream_connection.measured_bitrate * 1000.0);
			emit_json(j);
			svc_at = now; svc_loss = 0; svc_n = 0;
		}
	}
	uint8_t flags = (frames_lost > 0 ? 1 : 0) | (frame_recovered ? 2 : 0);
	emit(1, &flags, 1, buf, buf_size);
	return true;
}

static void audio_header_cb(ChiakiAudioHeader *h, void *user)
{
	(void)user;
	char j[160];
	snprintf(j, sizeof(j), "{\"t\":\"audio\",\"channels\":%u,\"rate\":%u,\"frame\":%u}", h->channels, h->rate, h->frame_size);
	emit_json(j);
}

static void audio_frame_cb(uint8_t *buf, size_t buf_size, void *user)
{
	(void)user;
	emit(2, buf, buf_size, NULL, 0);
}

static volatile bool quit_ = false;

// Rumble. A game asks for it as rumble (CHIAKI_EVENT_RUMBLE), or, on a PS5, plays the DualSense's haptics as sound:
// stereo 16-bit samples. Their loudness is turned into rumble here, the way chiaki-ng does for a pad without haptics,
// looked at every 50 ms (no more than 20 events a second) and 0 once they go quiet. The stronger of the two is sent,
// and only when it changes (the vehicle's page keeps a rumble going until it's told otherwise).
static pthread_mutex_t rumble_mu = PTHREAD_MUTEX_INITIALIZER;
static unsigned rumble_l = 0, rumble_r = 0, haptic_level = 0, sent_l = 0, sent_r = 0;
static uint64_t haptic_sum = 0;
static unsigned haptic_n = 0;

static void rumble_send_locked(void)
{
	unsigned l = rumble_l > haptic_level ? rumble_l : haptic_level;
	unsigned r = rumble_r > haptic_level ? rumble_r : haptic_level;
	if(l == sent_l && r == sent_r)
		return;
	sent_l = l; sent_r = r;
	char j[64];
	snprintf(j, sizeof(j), "{\"t\":\"rumble\",\"l\":%u,\"r\":%u}", l, r);
	emit_json(j);
}

static void haptics_frame_cb(uint8_t *buf, size_t buf_size, void *user)
{
	(void)user;
	size_t n = buf_size / 4;
	if(!n)
		return;
	uint64_t sum_l = 0, sum_r = 0;
	for(size_t i = 0; i < n; i++)
	{
		int16_t l = (int16_t)(buf[4 * i] | buf[4 * i + 1] << 8), r = (int16_t)(buf[4 * i + 2] | buf[4 * i + 3] << 8);
		sum_l += (uint64_t)(l < 0 ? -(int32_t)l : l);
		sum_r += (uint64_t)(r < 0 ? -(int32_t)r : r);
	}
	uint64_t level = (sum_l > sum_r ? sum_l : sum_r) * 2 / n; // (0 to 65536)
	if(level <= 100)
		level = 0; // (too faint to feel)
	pthread_mutex_lock(&rumble_mu);
	haptic_sum += level;
	haptic_n++;
	pthread_mutex_unlock(&rumble_mu);
}

static void *haptics_thread(void *arg)
{
	(void)arg;
	while(!quit_)
	{
		usleep(50000);
		pthread_mutex_lock(&rumble_mu);
		uint64_t avg = haptic_n ? haptic_sum / haptic_n : 0;
		haptic_sum = 0; haptic_n = 0;
		unsigned v = (unsigned)(avg >> 8);
		haptic_level = avg && v < 2 ? 2 : v > 255 ? 255 : v;
		rumble_send_locked();
		pthread_mutex_unlock(&rumble_mu);
	}
	return NULL;
}

static void event_cb(ChiakiEvent *event, void *user)
{
	(void)user;
	char j[512];
	switch(event->type)
	{
		case CHIAKI_EVENT_CONNECTED:
			emit_json("{\"t\":\"connected\"}");
			break;
		case CHIAKI_EVENT_QUIT:
		{
			char *p = j;
			p += snprintf(p, sizeof(j), "{\"t\":\"quit\",\"error\":%s,\"reason\":\"%s\"}",
				chiaki_quit_reason_is_error(event->quit.reason) ? "true" : "false",
				chiaki_quit_reason_string(event->quit.reason));
			emit_json(j);
			quit_ = true;
			break;
		}
		case CHIAKI_EVENT_HOLEPUNCH: // (through PSN: the second connection, the stream's)
			emit_json(event->data_holepunch.finished ? "{\"t\":\"psn\",\"step\":\"stream connection open\"}" : "{\"t\":\"psn\",\"step\":\"opening the stream connection\"}");
			break;
		case CHIAKI_EVENT_RUMBLE:
			pthread_mutex_lock(&rumble_mu);
			rumble_l = event->rumble.left;
			rumble_r = event->rumble.right;
			rumble_send_locked();
			pthread_mutex_unlock(&rumble_mu);
			break;
		case CHIAKI_EVENT_LOGIN_PIN_REQUEST:
			emit_json("{\"t\":\"pin\"}");
			break;
		case CHIAKI_EVENT_NICKNAME_RECEIVED:
		{
			char nick[sizeof(event->server_nickname) + 1] = { 0 };
			memcpy(nick, event->server_nickname, sizeof(event->server_nickname));
			for(char *c = nick; *c; c++) if(*c == '"' || *c == '\\' || (unsigned char)*c < 0x20) *c = ' ';
			snprintf(j, sizeof(j), "{\"t\":\"nickname\",\"name\":\"%s\"}", nick);
			emit_json(j);
			break;
		}
		default:
			break;
	}
}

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

static void psn_say_event(const char *step)
{
	char j[260];
	snprintf(j, sizeof(j), "{\"t\":\"psn\",\"step\":\"%s\"}", step);
	emit_json(j);
}

// Where the console is: its address at home with its keys, or "psn" with its id from Sony's list
// in place of the first key (the second is ignored: the link is made again over the connection).
static int cmd_stream(char **a)
{
	char *ip = a[0];
	bool ps5 = atoi(a[1]) != 0;
	bool psn = strcmp(ip, "psn") == 0;
	ChiakiConnectInfo ci;
	memset(&ci, 0, sizeof(ci));
	ci.ps5 = ps5;
	ci.host = psn ? NULL : ip;
	if(psn)
	{
		psn_say = psn_say_event;
		ci.holepunch_session = psn_connect(a[2], ps5);
		if(!ci.holepunch_session)
		{
			emit_json("{\"t\":\"quit\",\"error\":true,\"reason\":\"Couldn't reach the console through PSN\"}");
			return 1;
		}
	}
	else if(hex_decode(a[2], (uint8_t *)ci.regist_key, sizeof(ci.regist_key)) != 0 || hex_decode(a[3], ci.morning, sizeof(ci.morning)) != 0)
	{
		fprintf(stderr, "bad keys\n");
		return 2;
	}
	if(account_id(a[4], ci.psn_account_id) != 0)
		memset(ci.psn_account_id, 0, sizeof(ci.psn_account_id));
	int height = atoi(a[5]), fps = atoi(a[6]), kbps = atoi(a[7]);
	chiaki_connect_video_profile_preset(&ci.video_profile,
		height >= 1080 ? CHIAKI_VIDEO_RESOLUTION_PRESET_1080p : height >= 720 ? CHIAKI_VIDEO_RESOLUTION_PRESET_720p : CHIAKI_VIDEO_RESOLUTION_PRESET_540p,
		fps >= 60 ? CHIAKI_VIDEO_FPS_PRESET_60 : CHIAKI_VIDEO_FPS_PRESET_30);
	if(kbps > 0)
		ci.video_profile.bitrate = (unsigned)kbps;
	ci.video_profile.codec = (ps5 && strcmp(a[8], "h265") == 0) ? CHIAKI_CODEC_H265 : CHIAKI_CODEC_H264;
	ci.video_profile_auto_downgrade = true;
	ci.enable_keyboard = false;
	ci.enable_dualsense = true;
	ci.auto_regist = false;
	ci.packet_loss_max = 0.05;
	ci.enable_idr_on_fec_failure = true;

	ChiakiSession session;
	ChiakiErrorCode err = chiaki_session_init(&session, &ci, &log_);
	if(err != CHIAKI_ERR_SUCCESS)
	{
		fprintf(stderr, "session init failed: %s\n", chiaki_error_string(err));
		return 1;
	}
	chiaki_session_set_event_cb(&session, event_cb, NULL);
	chiaki_session_set_video_sample_cb(&session, video_cb, &session);
	ChiakiAudioSink sink = { .user = NULL, .header_cb = audio_header_cb, .frame_cb = audio_frame_cb };
	chiaki_session_set_audio_sink(&session, &sink);
	ChiakiAudioSink haptics = { .user = NULL, .header_cb = NULL, .frame_cb = haptics_frame_cb };
	chiaki_session_set_haptics_sink(&session, &haptics);
	if((err = chiaki_session_start(&session)) != CHIAKI_ERR_SUCCESS)
	{
		fprintf(stderr, "session start failed: %s\n", chiaki_error_string(err));
		chiaki_session_fini(&session);
		return 1;
	}
	pthread_t haptics_watch;
	if(pthread_create(&haptics_watch, NULL, haptics_thread, NULL) == 0)
		pthread_detach(haptics_watch);

	ChiakiControllerState pad;
	chiaki_controller_state_set_idle(&pad);
	uint8_t head[5], body[512];
	while(!quit_)
	{
		if(read_full(head, 5) != 0)
			break; // TesFlix closed our input: stop
		uint32_t len = ((uint32_t)head[1] << 24) | ((uint32_t)head[2] << 16) | ((uint32_t)head[3] << 8) | head[4];
		if(len > sizeof(body))
			break;
		if(len && read_full(body, len) != 0)
			break;
		if(head[0] == 1 && len >= 16)
		{
			pad.buttons = (uint32_t)body[0] | (uint32_t)body[1] << 8 | (uint32_t)body[2] << 16 | (uint32_t)body[3] << 24;
			pad.l2_state = body[4];
			pad.r2_state = body[5];
			pad.left_x = (int16_t)(body[6] | body[7] << 8);
			pad.left_y = (int16_t)(body[8] | body[9] << 8);
			pad.right_x = (int16_t)(body[10] | body[11] << 8);
			pad.right_y = (int16_t)(body[12] | body[13] << 8);
			chiaki_session_set_controller_state(&session, &pad);
		}
		else if(head[0] == 2)
		{
			body[len < sizeof(body) ? len : sizeof(body) - 1] = 0;
			if(strcmp((char *)body, "idr") == 0) chiaki_session_request_idr(&session);
			else if(strcmp((char *)body, "home") == 0) chiaki_session_go_home(&session);
			else if(strcmp((char *)body, "rest") == 0) { chiaki_session_goto_bed(&session); break; }
			else if(strcmp((char *)body, "stop") == 0) break;
		}
	}
	quit_ = true; // (the haptics watch stops)
	chiaki_session_stop(&session);
	chiaki_session_join(&session);
	chiaki_session_fini(&session);
	return 0;
}

int main(int argc, char **argv)
{
	setvbuf(stdout, NULL, _IOFBF, 1 << 20);
	chiaki_log_init(&log_, getenv("TC_CHIAKI_DEBUG") ? CHIAKI_LOG_ALL : (CHIAKI_LOG_ERROR | CHIAKI_LOG_WARNING | CHIAKI_LOG_INFO), log_cb, NULL);
	if(chiaki_lib_init() != CHIAKI_ERR_SUCCESS)
		return 1;
	if(argc >= 3 && strcmp(argv[1], "discover") == 0)
		return cmd_discover(argc - 2, argv + 2), fflush(stdout), 0;
	if(argc == 5 && strcmp(argv[1], "wake") == 0)
	{
		int r = cmd_wake(argv[2], argv[3], atoi(argv[4]) != 0);
		fflush(stdout);
		return r;
	}
	if(argc == 6 && strcmp(argv[1], "register") == 0)
	{
		int r = cmd_register(argv[2], argv[3], argv[4], atoi(argv[5]) != 0);
		fflush(stdout);
		return r;
	}
	if(argc == 5 && strcmp(argv[1], "psnlink") == 0)
	{
		int r = cmd_psnlink(argv[2], atoi(argv[3]) != 0, argv[4]);
		fflush(stdout);
		return r;
	}
	if(argc == 11 && strcmp(argv[1], "stream") == 0)
		return cmd_stream(argv + 2);
	fprintf(stderr, "usage: tc-chiaki discover|wake|register|psnlink|stream ...\n");
	return 2;
}
