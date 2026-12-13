package main

import "testing"

func TestSizeFor(t *testing.T) {
	for _, c := range []struct{ dpi, sw, sh, w, h int }{
		{96, 1920, 1080, 780, 520},   // 100%
		{144, 1920, 1080, 1170, 780}, // 150%: grows with the page
		{192, 3840, 2160, 1560, 1040},
		{144, 1366, 768, 921, 614}, // a small screen at 150%: held inside it, still 3:2
		{96, 0, 0, 780, 520},       // no screen size: the plain size
	} {
		if w, h := sizeFor(c.dpi, c.sw, c.sh); w != c.w || h != c.h {
			t.Errorf("sizeFor(%d, %d, %d) = %d x %d, want %d x %d", c.dpi, c.sw, c.sh, w, h, c.w, c.h)
		}
	}
}
