package main

import (
	"fmt"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// The Start menu shortcut, made with Windows' own shell-link object (IShellLinkW
// saved through IPersistFile), as installers do. (We used to ask PowerShell to
// make it, which antivirus software reads as a script dropping files.)

var (
	ole32            = windows.NewLazySystemDLL("ole32.dll")
	procCoInitialize = ole32.NewProc("CoInitializeEx")
	procCoCreate     = ole32.NewProc("CoCreateInstance")

	clsidShellLink = windows.GUID{Data1: 0x00021401, Data4: [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
	iidShellLinkW  = windows.GUID{Data1: 0x000214F9, Data4: [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
	iidPersistFile = windows.GUID{Data1: 0x0000010B, Data4: [8]byte{0xC0, 0, 0, 0, 0, 0, 0, 0x46}}
)

// Method n of a COM object's vtable (0-2 are IUnknown's).
func comCall(obj unsafe.Pointer, n int, args ...uintptr) uintptr {
	vtbl := *(**[32]uintptr)(obj)
	r, _, _ := syscall.SyscallN(vtbl[n], append([]uintptr{uintptr(obj)}, args...)...)
	return r
}

const (
	shellLinkSetIconLocation = 17
	shellLinkSetPath         = 20
	persistFileSave          = 6
	unknownRelease           = 2
)

func createShortcut(lnk, target string) error {
	procCoInitialize.Call(0, 2) // apartment-threaded; fine if the window already did it
	var link unsafe.Pointer
	if hr, _, _ := procCoCreate.Call(uintptr(unsafe.Pointer(&clsidShellLink)), 0, 1, uintptr(unsafe.Pointer(&iidShellLinkW)), uintptr(unsafe.Pointer(&link))); hr != 0 {
		return fmt.Errorf("shell link: %#x", hr)
	}
	defer comCall(link, unknownRelease)
	t, _ := windows.UTF16PtrFromString(target)
	comCall(link, shellLinkSetPath, uintptr(unsafe.Pointer(t)))
	comCall(link, shellLinkSetIconLocation, uintptr(unsafe.Pointer(t)), 0)
	var file unsafe.Pointer
	if hr := comCall(link, 0, uintptr(unsafe.Pointer(&iidPersistFile)), uintptr(unsafe.Pointer(&file))); hr != 0 {
		return fmt.Errorf("shell link file: %#x", hr)
	}
	defer comCall(file, unknownRelease)
	p, _ := windows.UTF16PtrFromString(lnk)
	if hr := comCall(file, persistFileSave, uintptr(unsafe.Pointer(p)), 1); hr != 0 {
		return fmt.Errorf("save shortcut: %#x", hr)
	}
	return nil
}
