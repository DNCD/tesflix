package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

var dwmSetWindowAttribute = windows.NewLazySystemDLL("dwmapi.dll").NewProc("DwmSetWindowAttribute")

// Dark title bar in TesFlix's near-black, so the window doesn't look like a
// light Windows dialog with a dark page inside (Windows 10 2004+ / 11).
func darkTitleBar(hwnd uintptr) {
	if hwnd == 0 || dwmSetWindowAttribute.Find() != nil {
		return
	}
	on := int32(1)
	dwmSetWindowAttribute.Call(hwnd, 20, uintptr(unsafe.Pointer(&on)), 4)      // DWMWA_USE_IMMERSIVE_DARK_MODE
	caption := uint32(0x00060505)                                              // COLORREF 0x00BBGGRR = #050506
	dwmSetWindowAttribute.Call(hwnd, 35, uintptr(unsafe.Pointer(&caption)), 4) // DWMWA_CAPTION_COLOR (Windows 11)
	text := uint32(0x00A19A9A)                                                 // #9A9AA1
	dwmSetWindowAttribute.Call(hwnd, 36, uintptr(unsafe.Pointer(&text)), 4)    // DWMWA_TEXT_COLOR
}

var (
	user32x          = windows.NewLazySystemDLL("user32.dll")
	getDpiForSystem  = user32x.NewProc("GetDpiForSystem")
	getSystemMetrics = user32x.NewProc("GetSystemMetrics")
)

// The window's size in screen pixels. The page is laid out for 780 x 520 at
// 100%: on a display set to 150% the page draws 1.5 times larger, so the
// window has to grow with it or the page is cut off. It stays inside the
// screen; a page with less room than it was laid out for shrinks itself (see
// fit in ui/index.html).
func windowSize() (w, h int) {
	dpi := 96
	if getDpiForSystem.Find() == nil { // Windows 10 1607+
		if d, _, _ := getDpiForSystem.Call(); d >= 96 && d <= 960 {
			dpi = int(d)
		}
	}
	sw, _, _ := getSystemMetrics.Call(0) // SM_CXSCREEN
	sh, _, _ := getSystemMetrics.Call(1) // SM_CYSCREEN
	return sizeFor(dpi, int(sw), int(sh))
}

// 780 x 520 at this display scale (96 is 100%), no larger than nine tenths of
// the screen's width or eight tenths of its height, and always 3:2.
func sizeFor(dpi, screenW, screenH int) (w, h int) {
	w, h = 780*dpi/96, 520*dpi/96
	if maxW, maxH := screenW*9/10, screenH*8/10; maxW > 0 && maxH > 0 && (w > maxW || h > maxH) {
		if w*maxH > h*maxW { // too wide for its height: the width decides
			w, h = maxW, h*maxW/w
		} else {
			w, h = w*maxH/h, maxH
		}
	}
	return w, h
}
