#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Foundation/Foundation.h>
#include <signal.h>

static CGEventRef PendingDragRelease = NULL;
static volatile sig_atomic_t DragInterrupted = 0;
static unsigned SessionDragPostsCompleted = 0;

// Only the bounded drag route uses the session stream. AppKit delegates an
// NSWindow drag to WindowServer, which cannot consume a process-only queue.
static void EmitSessionDragEvent(CGEventRef event) {
  CGEventPost(kCGSessionEventTap, event);
  SessionDragPostsCompleted += 1;
}

static void ReleasePendingDrag(void) {
  if (PendingDragRelease == NULL) return;
  CGEventRef release = PendingDragRelease;
  PendingDragRelease = NULL;
  EmitSessionDragEvent(release);
}

static void InterruptDrag(int number) {
  DragInterrupted = number;
}

static void Fail(NSString *message) {
  fprintf(stderr, "%s [sessionDragPostsCompleted=%u, releasePending=%s]\n", message.UTF8String,
    SessionDragPostsCompleted, PendingDragRelease == NULL ? "false" : "true");
  exit(2);
}

static long long ParseInteger(const char *text, NSString *label, long long minimum, long long maximum) {
  if (text == NULL || text[0] == '\0') Fail([NSString stringWithFormat:@"Missing %@.", label]);
  char *end = NULL;
  errno = 0;
  long long value = strtoll(text, &end, 10);
  if (errno != 0 || end == text || *end != '\0' || value < minimum || value > maximum) {
    Fail([NSString stringWithFormat:@"Invalid %@.", label]);
  }
  return value;
}

static double ParseNumber(const char *text, NSString *label) {
  if (text == NULL || text[0] == '\0') Fail([NSString stringWithFormat:@"Missing %@.", label]);
  char *end = NULL;
  errno = 0;
  double value = strtod(text, &end);
  if (errno != 0 || end == text || *end != '\0' || !isfinite(value) || fabs(value) > 32768.0) {
    Fail([NSString stringWithFormat:@"Invalid %@.", label]);
  }
  return value;
}

static NSDictionary *BoundsRecord(CGRect bounds) {
  return @{
    @"x": @(bounds.origin.x),
    @"y": @(bounds.origin.y),
    @"width": @(bounds.size.width),
    @"height": @(bounds.size.height),
  };
}

static NSArray<NSDictionary *> *WindowsForPid(pid_t pid) {
  CFArrayRef copied = CGWindowListCopyWindowInfo(
    kCGWindowListOptionAll | kCGWindowListExcludeDesktopElements,
    kCGNullWindowID
  );
  if (copied == NULL) Fail(@"The Quartz window server returned no window list.");
  NSArray *windowInfo = CFBridgingRelease(copied);
  NSMutableArray<NSDictionary *> *matches = [NSMutableArray array];
  for (NSDictionary *entry in windowInfo) {
    NSNumber *owner = entry[(__bridge id)kCGWindowOwnerPID];
    NSNumber *layer = entry[(__bridge id)kCGWindowLayer];
    NSNumber *number = entry[(__bridge id)kCGWindowNumber];
    NSDictionary *boundsValue = entry[(__bridge id)kCGWindowBounds];
    if (owner.intValue != pid || layer.integerValue != 0 || number == nil || boundsValue == nil) continue;
    CGRect bounds = CGRectZero;
    if (!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)boundsValue, &bounds)
      || !isfinite(bounds.origin.x) || !isfinite(bounds.origin.y)
      || bounds.size.width <= 0 || bounds.size.height <= 0) continue;
    // A regular AppKit application can own short off-screen menu-bar backing
    // surfaces at layer zero. They are not AIDraw editor windows. Keep this
    // driver bound to the product's generously larger editor/window contract.
    if (bounds.size.width < 320.0 || bounds.size.height < 240.0) continue;
    NSNumber *onScreen = entry[(__bridge id)kCGWindowIsOnscreen];
    [matches addObject:@{
      @"windowId": number,
      @"onScreen": @(onScreen.boolValue),
      @"bounds": BoundsRecord(bounds),
    }];
  }
  [matches sortUsingComparator:^NSComparisonResult(NSDictionary *left, NSDictionary *right) {
    return [left[@"windowId"] compare:right[@"windowId"]];
  }];
  return matches;
}

static NSArray<NSDictionary *> *VisibleWindowsForPid(pid_t pid) {
  NSArray<NSDictionary *> *windows = WindowsForPid(pid);
  NSPredicate *visible = [NSPredicate predicateWithBlock:^BOOL(NSDictionary *window, NSDictionary *bindings) {
    (void)bindings;
    return [window[@"onScreen"] boolValue];
  }];
  return [windows filteredArrayUsingPredicate:visible];
}

static NSDictionary *StandardButtonMetrics(void) {
  NSWindowStyleMask mask = NSWindowStyleMaskTitled
    | NSWindowStyleMaskClosable
    | NSWindowStyleMaskMiniaturizable
    | NSWindowStyleMaskResizable;
  NSWindow *probe = [[NSWindow alloc]
    initWithContentRect:NSMakeRect(0, 0, 480, 320)
    styleMask:mask
    backing:NSBackingStoreBuffered
    defer:YES];
  NSButton *close = [probe standardWindowButton:NSWindowCloseButton];
  NSButton *minimize = [probe standardWindowButton:NSWindowMiniaturizeButton];
  NSButton *zoom = [probe standardWindowButton:NSWindowZoomButton];
  if (close == nil || minimize == nil || zoom == nil) Fail(@"AppKit returned incomplete standard-window controls.");
  NSRect closeFrame = close.frame;
  NSRect minimizeFrame = minimize.frame;
  NSRect zoomFrame = zoom.frame;
  if (closeFrame.size.width <= 0 || closeFrame.size.height <= 0
    || NSMinX(minimizeFrame) <= NSMinX(closeFrame)
    || NSMinX(zoomFrame) <= NSMinX(minimizeFrame)) {
    Fail(@"AppKit returned invalid standard-window control geometry.");
  }
  return @{
    @"close": @{
      @"width": @(closeFrame.size.width),
      @"height": @(closeFrame.size.height),
    },
    @"minimize": @{
      @"offsetX": @(NSMinX(minimizeFrame) - NSMinX(closeFrame)),
      @"width": @(minimizeFrame.size.width),
      @"height": @(minimizeFrame.size.height),
    },
    @"zoom": @{
      @"offsetX": @(NSMinX(zoomFrame) - NSMinX(closeFrame)),
      @"width": @(zoomFrame.size.width),
      @"height": @(zoomFrame.size.height),
    },
  };
}

static void WriteJson(NSDictionary *value) {
  NSError *error = nil;
  NSData *data = [NSJSONSerialization dataWithJSONObject:value options:0 error:&error];
  if (data == nil || error != nil) Fail(@"The macOS window driver could not serialize its bounded result.");
  fwrite(data.bytes, 1, data.length, stdout);
  fputc('\n', stdout);
}

static NSDictionary *ExactVisibleWindow(
  pid_t pid,
  CGWindowID expectedWindowId,
  CGRect expectedBounds
) {
  NSArray<NSDictionary *> *windows = WindowsForPid(pid);
  if (windows.count != 1) Fail(@"The exact owner does not have exactly one native editor window.");
  NSDictionary *window = windows.firstObject;
  if ([window[@"windowId"] unsignedIntValue] != expectedWindowId || ![window[@"onScreen"] boolValue]) {
    Fail(@"The exact owner/window identity is no longer visible.");
  }
  NSDictionary *boundsValue = window[@"bounds"];
  CGRect actual = CGRectMake(
    [boundsValue[@"x"] doubleValue],
    [boundsValue[@"y"] doubleValue],
    [boundsValue[@"width"] doubleValue],
    [boundsValue[@"height"] doubleValue]
  );
  const double tolerance = 2.0;
  if (fabs(actual.origin.x - expectedBounds.origin.x) > tolerance
    || fabs(actual.origin.y - expectedBounds.origin.y) > tolerance
    || fabs(actual.size.width - expectedBounds.size.width) > tolerance
    || fabs(actual.size.height - expectedBounds.size.height) > tolerance) {
    Fail([NSString stringWithFormat:
      @"The exact owner/window bounds changed before input admission: expected %.3f,%.3f %.3fx%.3f; actual %.3f,%.3f %.3fx%.3f.",
      expectedBounds.origin.x, expectedBounds.origin.y,
      expectedBounds.size.width, expectedBounds.size.height,
      actual.origin.x, actual.origin.y,
      actual.size.width, actual.size.height]);
  }
  return window;
}

static NSDictionary *ApplicationReadiness(pid_t pid) {
  NSRunningApplication *application = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
  if (application == nil || application.processIdentifier != pid) {
    Fail(@"The exact owner PID is not one AppKit running application.");
  }
  NSRunningApplication *frontmost = NSWorkspace.sharedWorkspace.frontmostApplication;
  pid_t frontmostPid = frontmost == nil ? -1 : frontmost.processIdentifier;
  BOOL ready = !application.terminated
    && application.finishedLaunching
    && application.activationPolicy == NSApplicationActivationPolicyRegular
    && application.active
    && frontmostPid == pid;
  return @{
    @"pid": @(pid),
    @"terminated": @(application.terminated),
    @"finishedLaunching": @(application.finishedLaunching),
    @"activationPolicy": @(application.activationPolicy),
    @"active": @(application.active),
    @"frontmostPid": @(frontmostPid),
    @"readyForInput": @(ready),
  };
}

static NSDictionary *RefreshedApplicationReadiness(pid_t pid) {
  // NSRunningApplication documents its time-varying properties as advancing on
  // a common-mode run-loop turn. Give this short-lived helper one bounded turn
  // before admitting frontmost state instead of trusting a cached observation.
  [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
  return ApplicationReadiness(pid);
}

static NSDictionary *RequestExactApplicationActivation(pid_t pid) {
  NSRunningApplication *application = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
  if (application == nil || application.processIdentifier != pid || application.terminated) {
    Fail(@"The exact owner PID is not one live AppKit running application.");
  }
  NSDictionary *before = RefreshedApplicationReadiness(pid);
  NSArray<NSDictionary *> *windowsBefore = WindowsForPid(pid);
  BOOL requestAccepted = [application activateWithOptions:0];
  NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:0.5];
  while (deadline.timeIntervalSinceNow > 0) {
    [[NSRunLoop currentRunLoop]
      runMode:NSDefaultRunLoopMode
      beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
  }
  return @{
    @"version": @1,
    @"pid": @(pid),
    @"requestAccepted": @(requestAccepted),
    @"before": before,
    @"after": ApplicationReadiness(pid),
    @"windowsBefore": windowsBefore,
    @"windowsAfter": WindowsForPid(pid),
  };
}

static NSDictionary *ActivateExactApplication(
  pid_t pid,
  CGWindowID windowId,
  CGRect expectedBounds
) {
  NSDictionary *windowBefore = ExactVisibleWindow(pid, windowId, expectedBounds);
  NSDictionary *before = RefreshedApplicationReadiness(pid);
  NSRunningApplication *application = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
  if (application == nil || application.terminated
    || application.activationPolicy != NSApplicationActivationPolicyRegular) {
    Fail(@"The exact owner is not one activatable regular AppKit application.");
  }
  BOOL requested = ![before[@"readyForInput"] boolValue];
  BOOL requestAccepted = !requested || [application activateWithOptions:0];
  if (!requestAccepted) Fail(@"AppKit refused the exact owner's bounded activation request.");

  NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:3.0];
  NSDictionary *after = ApplicationReadiness(pid);
  while (![after[@"readyForInput"] boolValue] && deadline.timeIntervalSinceNow > 0) {
    [[NSRunLoop currentRunLoop]
      runMode:NSDefaultRunLoopMode
      beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
    after = ApplicationReadiness(pid);
  }
  if (![after[@"readyForInput"] boolValue]) {
    Fail(@"The exact owner did not become the frontmost ready application within 3000 ms.");
  }
  NSDictionary *windowAfter = ExactVisibleWindow(pid, windowId, expectedBounds);
  return @{
    @"version": @1,
    @"activated": @YES,
    @"activationRequested": @(requested),
    @"requestAccepted": @(requestAccepted),
    @"pid": @(pid),
    @"windowId": @(windowId),
    @"before": before,
    @"after": after,
    @"windowBefore": windowBefore,
    @"windowAfter": windowAfter,
  };
}

static NSDictionary *CloseExactApplicationWindow(
  pid_t pid,
  CGWindowID windowId,
  CGRect expectedBounds
) {
  if (!CGPreflightPostEventAccess()) Fail(@"CoreGraphics event-posting access is not pre-authorized; no prompt was requested.");
  NSDictionary *windowBefore = ExactVisibleWindow(pid, windowId, expectedBounds);
  NSDictionary *applicationReadiness = RefreshedApplicationReadiness(pid);
  if (![applicationReadiness[@"readyForInput"] boolValue]) {
    Fail(@"The exact owner is not frontmost and input-ready before its close accelerator.");
  }
  CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStatePrivate);
  if (source == NULL) Fail(@"CoreGraphics could not create the bounded close-accelerator event source.");
  // macOS virtual key code 118 is F4. AIDraw's native menu declares Alt+F4
  // as Close Editor Window on every supported desktop platform.
  CGEventRef keyDown = CGEventCreateKeyboardEvent(source, (CGKeyCode)118, true);
  CGEventRef keyUp = CGEventCreateKeyboardEvent(source, (CGKeyCode)118, false);
  if (keyDown == NULL || keyUp == NULL) {
    if (keyDown != NULL) CFRelease(keyDown);
    if (keyUp != NULL) CFRelease(keyUp);
    CFRelease(source);
    Fail(@"CoreGraphics could not create the bounded close-accelerator key events.");
  }
  CGEventSetFlags(keyDown, kCGEventFlagMaskAlternate);
  CGEventSetFlags(keyUp, kCGEventFlagMaskAlternate);
  CGEventPostToPid(pid, keyDown);
  [NSThread sleepForTimeInterval:0.06];
  CGEventPostToPid(pid, keyUp);
  CFRelease(keyDown);
  CFRelease(keyUp);
  CFRelease(source);
  [NSThread sleepForTimeInterval:0.25];
  return @{
    @"version": @1,
    @"action": @"close-window",
    @"posted": @YES,
    @"pid": @(pid),
    @"windowId": @(windowId),
    @"applicationReadiness": applicationReadiness,
    @"windowBefore": windowBefore,
    @"windowsAfter": WindowsForPid(pid),
  };
}

static void PostMouseEvent(
  pid_t pid,
  CGWindowID windowId,
  CGRect windowFrame,
  CGEventSourceRef source,
  CGEventType type,
  CGPoint point,
  CGEventFlags flags
) {
  NSEventType nativeType;
  switch (type) {
    case kCGEventMouseMoved: nativeType = NSEventTypeMouseMoved; break;
    case kCGEventLeftMouseDown: nativeType = NSEventTypeLeftMouseDown; break;
    case kCGEventLeftMouseDragged: nativeType = NSEventTypeLeftMouseDragged; break;
    case kCGEventLeftMouseUp: nativeType = NSEventTypeLeftMouseUp; break;
    default: Fail(@"The bounded mouse event type is not allowlisted."); return;
  }
  static NSInteger eventNumber = 0;
  static NSInteger mouseDownNumber = 0;
  if (type == kCGEventLeftMouseDown) mouseDownNumber = ++eventNumber;
  NSInteger nativeEventNumber = type == kCGEventMouseMoved ? ++eventNumber : mouseDownNumber;
  if (nativeEventNumber == 0) Fail(@"A matching mouse-down number is required before mouse-up or drag.");
  // This helper has no NSWindow for the other process's window number.
  // AppKit's CGEvent conversion therefore flips y against the primary screen.
  // The PID event queue needs the target point relative to the nominal window's
  // upper-left corner; verify that exact encoded location before posting.
  CGPoint windowPoint = CGPointMake(point.x - windowFrame.origin.x,
    point.y - windowFrame.origin.y);
  NSScreen *primaryScreen = NSScreen.screens.firstObject;
  if (primaryScreen == nil) Fail(@"The primary AppKit screen is unavailable.");
  NSPoint location = NSMakePoint(windowPoint.x, NSMaxY(primaryScreen.frame) - windowPoint.y);
  NSEvent *native = [NSEvent mouseEventWithType:nativeType
    location:location modifierFlags:(NSEventModifierFlags)flags
    timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:windowId
    context:nil eventNumber:nativeEventNumber clickCount:1
    pressure:(type == kCGEventLeftMouseDown || type == kCGEventLeftMouseDragged) ? 1.0 : 0.0];
  if (native == nil || native.CGEvent == NULL) Fail(@"AppKit could not create the exact-window mouse event.");
  CGEventRef event = CGEventCreateCopy(native.CGEvent);
  if (event == NULL) Fail(@"CoreGraphics could not copy the exact-window mouse event.");
  CGEventSetSource(event, source);
  CGEventSetIntegerValueField(event, kCGMouseEventClickState, 1);
  CGEventSetIntegerValueField(event, kCGMouseEventWindowUnderMousePointer, windowId);
  CGEventSetIntegerValueField(event, kCGMouseEventWindowUnderMousePointerThatCanHandleThisEvent, windowId);
  CGEventSetFlags(event, flags);
  NSEvent *roundTrip = [NSEvent eventWithCGEvent:event];
  CGPoint encodedLocation = CGEventGetLocation(event);
  if (roundTrip.windowNumber != windowId
    || fabs(roundTrip.locationInWindow.x - location.x) > 0.001
    || fabs(roundTrip.locationInWindow.y - location.y) > 0.001
    || fabs(encodedLocation.x - windowPoint.x) > 0.001
    || fabs(encodedLocation.y - windowPoint.y) > 0.001) {
    CFRelease(event);
    Fail(@"The bounded mouse event lost its exact window device or base-coordinate location.");
  }
  CGEventPostToPid(pid, event);
  CFRelease(event);
}

static void ValidateLocalPoint(CGPoint point, CGRect bounds, NSString *label) {
  if (point.x < 0 || point.y < 0 || point.x >= bounds.size.width || point.y >= bounds.size.height) {
    Fail([NSString stringWithFormat:@"The %@ point is outside the exact window bounds.", label]);
  }
}

static BOOL DragGeometryAdmits(CGRect initial, CGRect current, CGPoint start, CGPoint end, CGPoint point) {
  const double tolerance = 2.0;
  double delta = end.x - start.x;
  double movement = current.origin.x - initial.origin.x;
  return fabs(delta) >= 1.0 && fabs(delta) <= 120.0 && fabs(end.y - start.y) <= tolerance
    && fabs(current.origin.y - initial.origin.y) <= tolerance
    && fabs(current.size.width - initial.size.width) <= tolerance
    && fabs(current.size.height - initial.size.height) <= tolerance
    && movement >= MIN(0.0, delta) - tolerance && movement <= MAX(0.0, delta) + tolerance
    && CGRectContainsPoint(CGRectInset(current, tolerance, tolerance), point);
}

static void AdmitSessionDragPoint(pid_t pid, CGWindowID windowId, CGRect initial,
  CGPoint start, CGPoint end, CGPoint point) {
  if (DragInterrupted) Fail(@"The bounded native drag was interrupted; its held button is released on exit.");
  if (!CGPreflightPostEventAccess()) Fail(@"The bounded native drag lost event-posting permission.");
  if (![RefreshedApplicationReadiness(pid)[@"readyForInput"] boolValue]) {
    Fail(@"The exact owner lost frontmost readiness during the bounded native drag.");
  }
  NSArray<NSDictionary *> *windows = WindowsForPid(pid);
  if (windows.count != 1 || [windows[0][@"windowId"] unsignedIntValue] != windowId
    || ![windows[0][@"onScreen"] boolValue]) {
    Fail(@"The bounded native drag lost its sole exact visible editor window.");
  }
  NSDictionary *b = windows[0][@"bounds"];
  CGRect current = CGRectMake([b[@"x"] doubleValue], [b[@"y"] doubleValue],
    [b[@"width"] doubleValue], [b[@"height"] doubleValue]);
  if (!DragGeometryAdmits(initial, current, start, end, point)) {
    Fail(@"The native drag point or window escaped its admitted horizontal movement corridor.");
  }
  // AppKit defines this public query as the frontmost window that would be hit
  // by mouseDown. Raw Quartz rectangle overlap also includes surfaces that do
  // not receive input and is not a mouse-routing contract.
  NSScreen *primaryScreen = NSScreen.screens.firstObject;
  if (primaryScreen == nil) Fail(@"The native drag has no primary screen coordinate reference.");
  NSPoint screenPoint = NSMakePoint(point.x, NSMaxY(primaryScreen.frame) - point.y);
  NSInteger hitWindow = [NSWindow windowNumberAtPoint:screenPoint belowWindowWithWindowNumber:0];
  if (hitWindow != windowId) {
    Fail([NSString stringWithFormat:@"The native drag mouse-down hit window differs: expected %u, actual %ld.",
      windowId, (long)hitWindow]);
  }
}

static CGEventRef CreateSessionDragEvent(CGEventSourceRef source, CGEventType type,
  CGPoint point, CGPoint previous) {
  CGEventRef event = CGEventCreateMouseEvent(source, type, point, kCGMouseButtonLeft);
  if (event == NULL) Fail(@"CoreGraphics could not preallocate the bounded native drag.");
  CGEventSetFlags(event, 0);
  CGEventSetIntegerValueField(event, kCGMouseEventNumber, 1);
  CGEventSetIntegerValueField(event, kCGMouseEventClickState, 1);
  CGEventSetIntegerValueField(event, kCGMouseEventDeltaX, (int64_t)llround(point.x - previous.x));
  CGEventSetIntegerValueField(event, kCGMouseEventDeltaY, (int64_t)llround(point.y - previous.y));
  return event;
}

static void PostBoundedSessionDrag(pid_t pid, CGWindowID windowId, CGRect initial,
  CGEventSourceRef source, CGPoint start, CGPoint end) {
  if (!DragGeometryAdmits(initial, initial, start, end, start)
    || !DragGeometryAdmits(initial, initial, start, end, end)) {
    Fail(@"Only an in-window horizontal native drag of 1 through 120 pixels is admitted.");
  }
  CGEventFlags modifiers = kCGEventFlagMaskShift | kCGEventFlagMaskControl
    | kCGEventFlagMaskAlternate | kCGEventFlagMaskCommand;
  if (CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState, kCGMouseButtonLeft)
    || (CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState) & modifiers) != 0) {
    Fail(@"The bounded native drag requires an idle primary button and no held modifiers.");
  }
  // The standalone helper must initialize AppKit before its public cross-app
  // mouse-hit query can resolve windows. Initialization needs no helper window,
  // activation, policy change, or finishLaunching call.
  NSApplication *application = [NSApplication sharedApplication];
  if (application == nil || application.activationPolicy != NSApplicationActivationPolicyProhibited
    || application.windows.count != 0
    || NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier != pid) {
    Fail(@"The native drag hit-query helper must remain prohibited and windowless with the exact owner frontmost.");
  }
  const int steps = 8;
  CGPoint points[9];
  CGEventRef events[9] = {NULL};
  CGEventRef releases[9] = {NULL};
  // Every possible release is allocated before the first down. The pending
  // release always uses the last admitted posted point and matching event ID.
  for (int step = 0; step <= steps; step += 1) {
    double progress = (double)step / steps;
    points[step] = CGPointMake(start.x + (end.x - start.x) * progress,
      start.y + (end.y - start.y) * progress);
    CGPoint previous = step == 0 ? start : points[step - 1];
    events[step] = CreateSessionDragEvent(source,
      step == 0 ? kCGEventLeftMouseDown : kCGEventLeftMouseDragged, points[step], previous);
    releases[step] = CreateSessionDragEvent(source, kCGEventLeftMouseUp, points[step], points[step]);
  }
  if (atexit(ReleasePendingDrag) != 0) Fail(@"The bounded native drag could not register release cleanup.");
  struct sigaction action = {0};
  action.sa_handler = InterruptDrag;
  sigemptyset(&action.sa_mask);
  if (sigaction(SIGINT, &action, NULL) != 0 || sigaction(SIGTERM, &action, NULL) != 0
    || sigaction(SIGHUP, &action, NULL) != 0) {
    Fail(@"The bounded native drag could not establish interruption cleanup.");
  }
  for (int step = 0; step <= steps; step += 1) {
    AdmitSessionDragPoint(pid, windowId, initial, start, end, points[step]);
    PendingDragRelease = releases[step];
    EmitSessionDragEvent(events[step]);
    [NSThread sleepForTimeInterval:step == 0 ? 0.15 : 0.025];
  }
  AdmitSessionDragPoint(pid, windowId, initial, start, end, end);
  ReleasePendingDrag();
  for (int step = 0; step <= steps; step += 1) {
    CFRelease(events[step]);
    CFRelease(releases[step]);
  }
}

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    if (argc < 2) Fail(@"Usage: macos-window-chrome-driver preflight|inspect|inspect-visible|request-activation|activate|close-window|click|option-click|drag <exact arguments>.");
    NSString *command = [NSString stringWithUTF8String:argv[1]];
    if ([command isEqualToString:@"preflight"]) {
      if (argc != 2) Fail(@"The preflight command accepts no owner or action arguments.");
      WriteJson(@{
        @"version": @1,
        @"postEventAccess": @(CGPreflightPostEventAccess()),
      });
      return 0;
    }
    if (argc < 3) Fail(@"The macOS window driver command requires one exact owner PID.");
    pid_t pid = (pid_t)ParseInteger(argv[2], @"owner PID", 1, INT_MAX);
    if ([command isEqualToString:@"inspect"]) {
      if (argc != 3) Fail(@"The inspect command accepts only one exact owner PID.");
      WriteJson(@{
        @"version": @1,
        @"pid": @(pid),
        @"postEventAccess": @(CGPreflightPostEventAccess()),
        @"applicationReadiness": RefreshedApplicationReadiness(pid),
        @"windows": WindowsForPid(pid),
        @"buttonMetrics": StandardButtonMetrics(),
      });
      return 0;
    }
    if ([command isEqualToString:@"inspect-visible"]) {
      if (argc != 3) Fail(@"The inspect-visible command accepts only one exact owner PID.");
      WriteJson(@{
        @"version": @1,
        @"pid": @(pid),
        @"postEventAccess": @(CGPreflightPostEventAccess()),
        @"applicationReadiness": RefreshedApplicationReadiness(pid),
        @"windows": VisibleWindowsForPid(pid),
        @"buttonMetrics": StandardButtonMetrics(),
      });
      return 0;
    }
    if ([command isEqualToString:@"request-activation"]) {
      if (argc != 3) Fail(@"The request-activation command accepts only one exact owner PID.");
      WriteJson(RequestExactApplicationActivation(pid));
      return 0;
    }

    if ([command isEqualToString:@"activate"]) {
      if (argc != 8) Fail(@"The activate command requires one exact owner/window/current-bounds shape.");
      if (!CGPreflightPostEventAccess()) Fail(@"CoreGraphics event-posting access is not pre-authorized; no prompt was requested.");
      CGWindowID windowId = (CGWindowID)ParseInteger(argv[3], @"window ID", 1, UINT_MAX);
      CGRect expectedBounds = CGRectMake(
        ParseNumber(argv[4], @"expected x"),
        ParseNumber(argv[5], @"expected y"),
        ParseNumber(argv[6], @"expected width"),
        ParseNumber(argv[7], @"expected height")
      );
      if (expectedBounds.size.width <= 0 || expectedBounds.size.height <= 0) Fail(@"The expected window bounds are empty.");
      WriteJson(ActivateExactApplication(pid, windowId, expectedBounds));
      return 0;
    }
    if ([command isEqualToString:@"close-window"]) {
      if (argc != 8) Fail(@"The close-window command requires one exact owner/window/current-bounds shape.");
      CGWindowID windowId = (CGWindowID)ParseInteger(argv[3], @"window ID", 1, UINT_MAX);
      CGRect expectedBounds = CGRectMake(
        ParseNumber(argv[4], @"expected x"),
        ParseNumber(argv[5], @"expected y"),
        ParseNumber(argv[6], @"expected width"),
        ParseNumber(argv[7], @"expected height")
      );
      if (expectedBounds.size.width <= 0 || expectedBounds.size.height <= 0) Fail(@"The expected window bounds are empty.");
      WriteJson(CloseExactApplicationWindow(pid, windowId, expectedBounds));
      return 0;
    }

    BOOL dragging = [command isEqualToString:@"drag"];
    BOOL optionClick = [command isEqualToString:@"option-click"];
    if (![command isEqualToString:@"click"] && !optionClick && !dragging) Fail(@"The macOS window driver command is not allowlisted.");
    if ((!dragging && argc != 14) || (dragging && argc != 16)) Fail(@"The macOS window driver received the wrong exact action shape.");
    if (!CGPreflightPostEventAccess()) Fail(@"CoreGraphics event-posting access is not pre-authorized; no prompt was requested.");

    CGWindowID windowId = (CGWindowID)ParseInteger(argv[3], @"window ID", 1, UINT_MAX);
    CGRect expectedBounds = CGRectMake(
      ParseNumber(argv[4], @"expected x"),
      ParseNumber(argv[5], @"expected y"),
      ParseNumber(argv[6], @"expected width"),
      ParseNumber(argv[7], @"expected height")
    );
    if (expectedBounds.size.width <= 0 || expectedBounds.size.height <= 0) Fail(@"The expected window bounds are empty.");
    NSDictionary *applicationReadiness = RefreshedApplicationReadiness(pid);
    if (![applicationReadiness[@"readyForInput"] boolValue]) {
      Fail(@"The exact owner is not frontmost and input-ready immediately before event posting.");
    }
    NSDictionary *window = ExactVisibleWindow(pid, windowId, expectedBounds);
    applicationReadiness = ApplicationReadiness(pid);
    if (![applicationReadiness[@"readyForInput"] boolValue]) {
      Fail(@"The exact owner lost frontmost readiness during window admission.");
    }
    NSDictionary *boundsValue = window[@"bounds"];
    CGRect currentBounds = CGRectMake(
      [boundsValue[@"x"] doubleValue],
      [boundsValue[@"y"] doubleValue],
      [boundsValue[@"width"] doubleValue],
      [boundsValue[@"height"] doubleValue]
    );
    CGRect windowFrame = CGRectMake(
      ParseNumber(argv[8], @"nominal frame x"), ParseNumber(argv[9], @"nominal frame y"),
      ParseNumber(argv[10], @"nominal frame width"), ParseNumber(argv[11], @"nominal frame height")
    );
    if (windowFrame.size.width <= 0 || windowFrame.size.height <= 0
      || !CGRectContainsRect(windowFrame, currentBounds)) {
      Fail(@"The supplied nominal AppKit frame does not contain the exact current Quartz visible bounds.");
    }
    CGPoint startLocal = CGPointMake(ParseNumber(argv[12], @"start x"), ParseNumber(argv[13], @"start y"));
    ValidateLocalPoint(startLocal, currentBounds, @"start");
    CGPoint start = CGPointMake(currentBounds.origin.x + startLocal.x, currentBounds.origin.y + startLocal.y);
    CGPoint end = start;
    if (dragging) {
      CGPoint endLocal = CGPointMake(ParseNumber(argv[14], @"end x"), ParseNumber(argv[15], @"end y"));
      ValidateLocalPoint(endLocal, currentBounds, @"end");
      end = CGPointMake(currentBounds.origin.x + endLocal.x, currentBounds.origin.y + endLocal.y);
    }

    CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStatePrivate);
    if (source == NULL) Fail(@"CoreGraphics could not create a private bounded event source.");
    CGEventFlags flags = optionClick ? kCGEventFlagMaskAlternate : 0;
    if (dragging) {
      PostBoundedSessionDrag(pid, windowId, currentBounds, source, start, end);
    } else {
      PostMouseEvent(pid, windowId, windowFrame, source, kCGEventMouseMoved, start, flags);
      [NSThread sleepForTimeInterval:0.15];
      PostMouseEvent(pid, windowId, windowFrame, source, kCGEventLeftMouseDown, start, flags);
      [NSThread sleepForTimeInterval:0.06];
      PostMouseEvent(pid, windowId, windowFrame, source, kCGEventLeftMouseUp, end, flags);
    }
    CFRelease(source);
    WriteJson(@{
      @"version": @1,
      @"action": dragging ? @"drag" : (optionClick ? @"option-click" : @"click"),
      @"posted": @YES,
      @"postCallCompleted": @YES,
      @"deliveryAcknowledged": @NO,
      @"eventRoute": dragging ? @"bounded-window-server-drag" : @"exact-pid-click",
      @"sessionDragPostsCompleted": @(SessionDragPostsCompleted),
      @"sessionDragReleasePending": @(PendingDragRelease != NULL),
      @"pid": @(pid),
      @"windowId": @(windowId),
      @"applicationReadiness": applicationReadiness,
      @"nativeBounds": BoundsRecord(currentBounds),
    });
  }
  return 0;
}
