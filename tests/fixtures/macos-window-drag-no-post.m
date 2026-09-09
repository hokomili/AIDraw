#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include <assert.h>

static unsigned Releases = 0;
static void RecordSessionEvent(CGEventTapLocation tap, CGEventRef event) {
  assert(tap == kCGSessionEventTap);
  assert(CGEventGetType(event) == kCGEventLeftMouseUp);
  assert(CGEventGetIntegerValueField(event, kCGMouseEventNumber) == 1);
  CGPoint point = CGEventGetLocation(event);
  assert(point.x == 368 && point.y == 58);
  Releases += 1;
}
static void RefusePidEvent(pid_t pid, CGEventRef event) {
  (void)pid; (void)event;
  abort();
}
// Both posting APIs are replaced before including the real driver. This
// fixture creates no application/window, enumerates none, and sends no input.
#define CGEventPost RecordSessionEvent
#define CGEventPostToPid RefusePidEvent
#define main UncalledNativeDriverMain
#include "../../scripts/macos-window-chrome-driver.m"
#undef main
#undef CGEventPost
#undef CGEventPostToPid

static void CheckExitRelease(void) {
  assert(Releases == 1 && PendingDragRelease == NULL);
  puts("EXIT_RELEASE_PASS");
}

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    (void)argv;
    CGRect initial = CGRectMake(200, 30, 1520, 940);
    CGPoint start = CGPointMake(288, 58), end = CGPointMake(368, 58);
    assert(DragGeometryAdmits(initial, initial, start, end, start));
    assert(DragGeometryAdmits(initial, CGRectOffset(initial, 80, 0), start, end, end));
    assert(!DragGeometryAdmits(initial, CGRectOffset(initial, 83, 0), start, end, end));
    assert(!DragGeometryAdmits(initial, CGRectOffset(initial, -3, 0), start, end, start));
    assert(!DragGeometryAdmits(initial, CGRectOffset(initial, 0, 3), start, end, start));
    assert(!DragGeometryAdmits(initial, CGRectMake(200, 30, 1517, 940), start, end, start));
    assert(!DragGeometryAdmits(initial, initial, start, CGPointMake(409, 58), start));
    assert(!DragGeometryAdmits(initial, initial, start, CGPointMake(368, 61), start));
    assert(!DragGeometryAdmits(initial, initial, start, start, start));
    assert(!DragGeometryAdmits(initial, initial, start, end, CGPointMake(201, 58)));
    CGPoint leftEnd = CGPointMake(208, 58);
    assert(DragGeometryAdmits(initial, CGRectOffset(initial, -80, 0), start, leftEnd, leftEnd));
    assert(!DragGeometryAdmits(initial, CGRectOffset(initial, -83, 0), start, leftEnd, leftEnd));
    CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStatePrivate);
    assert(source != NULL);
    CGEventRef down = CreateSessionDragEvent(source, kCGEventLeftMouseDown, start, start);
    CGEventRef release = CreateSessionDragEvent(source, kCGEventLeftMouseUp, end, end);
    assert(CGEventGetIntegerValueField(down, kCGMouseEventNumber)
      == CGEventGetIntegerValueField(release, kCGMouseEventNumber));
    PendingDragRelease = release;
    if (argc > 1) {
      assert(atexit(CheckExitRelease) == 0);
      assert(atexit(ReleasePendingDrag) == 0);
      Fail(@"Synthetic admission failure");
    }
    ReleasePendingDrag();
    ReleasePendingDrag();
    assert(Releases == 1 && PendingDragRelease == NULL);
    CFRelease(release); CFRelease(down); CFRelease(source);
    puts("CORRIDOR_AND_RELEASE_PASS");
  }
  return 0;
}
