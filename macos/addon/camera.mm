#include <napi.h>
#import <AVFoundation/AVFoundation.h>
#import <CoreImage/CoreImage.h>
#import <Vision/Vision.h>

static const int kGridCols = 32;
static const int kGridRows = 18;

static NSString *JsonString(id object) {
  NSData *data = [NSJSONSerialization dataWithJSONObject:object options:0 error:nil];
  if (!data) return @"{}";
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

static void Finish(Napi::ThreadSafeFunction tsfn, NSDictionary *payload) {
  std::string *copy = new std::string(JsonString(payload).UTF8String);
  tsfn.BlockingCall(copy, [](Napi::Env env, Napi::Function callback, std::string *value) {
    callback.Call({Napi::String::New(env, *value)});
    delete value;
  });
  tsfn.Release();
}

// Thresholds match motionTriggered in shared/cameras.ts.
static BOOL MotionTriggered(const uint8_t *previous, const uint8_t *next, int count, double gapSeconds) {
  if (gapSeconds < 0.5 || count <= 0) return NO;
  int changed = 0;
  for (int i = 0; i < count; i++) {
    int delta = (int)previous[i] - (int)next[i];
    if (delta < 0) delta = -delta;
    if (delta > 24) changed++;
  }
  return ((double)changed / (double)count) > 0.08;
}

static NSData *LuminanceGrid(CVImageBufferRef image) {
  if (!image) return nil;
  CVPixelBufferLockBaseAddress(image, kCVPixelBufferLock_ReadOnly);
  uint8_t *base = (uint8_t *)CVPixelBufferGetBaseAddressOfPlane(image, 0);
  size_t width = CVPixelBufferGetWidth(image);
  size_t height = CVPixelBufferGetHeight(image);
  size_t stride = CVPixelBufferGetBytesPerRowOfPlane(image, 0);
  NSMutableData *data = nil;
  if (base && width >= kGridCols && height >= kGridRows && stride >= width) {
    data = [NSMutableData dataWithLength:kGridCols * kGridRows];
    uint8_t *grid = (uint8_t *)data.mutableBytes;
    for (int row = 0; row < kGridRows; row++) {
      size_t y = (size_t)row * height / kGridRows;
      uint8_t *line = base + y * stride;
      for (int col = 0; col < kGridCols; col++) {
        size_t x = (size_t)col * width / kGridCols;
        grid[row * kGridCols + col] = line[x];
      }
    }
  }
  CVPixelBufferUnlockBaseAddress(image, kCVPixelBufferLock_ReadOnly);
  return data;
}

@interface SilentRecorder : NSObject <AVCaptureVideoDataOutputSampleBufferDelegate>
@property(nonatomic, strong) AVCaptureSession *session;
@property(nonatomic, strong) AVAssetWriter *writer;
@property(nonatomic, strong) AVAssetWriterInput *writerInput;
@property(nonatomic, strong) dispatch_queue_t queue;
@property(nonatomic, strong) NSMutableArray<NSNumber *> *seenAtMs;
@property(nonatomic, strong) NSMutableArray<NSString *> *plateText;
@property(nonatomic, strong) NSData *still;
@property(nonatomic, strong) NSData *previousGrid;
@property(nonatomic, copy) void (^done)(NSDictionary *result);
@property(nonatomic, assign) BOOL started;
@property(nonatomic, assign) BOOL finished;
@property(nonatomic, assign) BOOL watch;
@property(nonatomic, assign) BOOL cancelled;
@property(nonatomic, assign) BOOL completed;
@property(nonatomic, assign) BOOL finishArmed;
@property(nonatomic, assign) int seconds;
@property(nonatomic, assign) CFAbsoluteTime began;
@property(nonatomic, assign) CFAbsoluteTime previousAt;
@property(nonatomic, assign) CFTimeInterval lastVision;
@property(nonatomic, strong) NSString *path;
@property(nonatomic, assign) CMTime firstTime;
@end

static SilentRecorder *ActiveWatch = nil;

@implementation SilentRecorder

- (instancetype)initWithSeconds:(int)seconds {
  self = [super init];
  if (!self) return nil;
  _seconds = seconds;
  _seenAtMs = [NSMutableArray array];
  _plateText = [NSMutableArray array];
  _queue = dispatch_queue_create("observer.silent-camera", DISPATCH_QUEUE_SERIAL);
  _firstTime = kCMTimeInvalid;
  _lastVision = -1;
  _previousAt = 0;
  return self;
}

- (void)complete:(NSDictionary *)payload {
  dispatch_async(self.queue, ^{
    if (self.completed) return;
    self.completed = YES;
    void (^done)(NSDictionary *) = self.done;
    self.done = nil;
    if (done) done(payload);
  });
}

- (void)cancel {
  self.cancelled = YES;
  dispatch_async(self.queue, ^{
    if (self.finished) return;
    self.finished = YES;
    [self.session stopRunning];
    if (self.writer && self.writer.status == AVAssetWriterStatusWriting) [self.writer cancelWriting];
    if (self.path.length) [[NSFileManager defaultManager] removeItemAtPath:self.path error:nil];
    [self complete:@{@"stopped": @YES}];
  });
}

- (BOOL)openWriter {
  if (self.writer) return YES;
  NSString *path = [NSTemporaryDirectory() stringByAppendingPathComponent:[NSString stringWithFormat:@"%@.mp4", NSUUID.UUID.UUIDString]];
  self.path = path;
  [[NSFileManager defaultManager] removeItemAtPath:path error:nil];
  NSError *error = nil;
  AVAssetWriter *writer = [AVAssetWriter assetWriterWithURL:[NSURL fileURLWithPath:path] fileType:AVFileTypeMPEG4 error:&error];
  if (!writer) return NO;
  self.writer = writer;
  return YES;
}

- (void)armFinish {
  if (self.finishArmed) return;
  self.finishArmed = YES;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)self.seconds * NSEC_PER_SEC), self.queue, ^{
    [self finish];
  });
}

- (BOOL)prepareSession:(NSString **)reason {
  AVCaptureDevice *device = [AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo];
  if (!device) {
    *reason = @"camera is unavailable";
    return NO;
  }
  NSError *error = nil;
  AVCaptureDeviceInput *input = [AVCaptureDeviceInput deviceInputWithDevice:device error:&error];
  if (!input) {
    *reason = @"camera is unavailable";
    return NO;
  }
  AVCaptureSession *session = [[AVCaptureSession alloc] init];
  session.sessionPreset = AVCaptureSessionPreset1280x720;
  if (![session canAddInput:input]) {
    *reason = @"camera is unavailable";
    return NO;
  }
  [session addInput:input];
  AVCaptureVideoDataOutput *output = [[AVCaptureVideoDataOutput alloc] init];
  output.videoSettings = @{(__bridge NSString *)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_420YpCbCr8BiPlanarFullRange)};
  output.alwaysDiscardsLateVideoFrames = YES;
  [output setSampleBufferDelegate:self queue:self.queue];
  if (![session canAddOutput:output]) {
    *reason = @"camera is unavailable";
    return NO;
  }
  [session addOutput:output];
  for (AVCaptureInput *existing in session.inputs) {
    for (AVCaptureInputPort *port in existing.ports) {
      if ([port.mediaType isEqualToString:AVMediaTypeAudio]) {
        *reason = @"audio is not recorded";
        return NO;
      }
    }
  }
  self.session = session;
  return YES;
}

- (void)start:(void (^)(NSDictionary *result))done {
  self.done = done;
  NSString *reason = nil;
  if (![self prepareSession:&reason]) {
    [self complete:@{@"error": reason ?: @"camera is unavailable"}];
    return;
  }
  if (!self.watch && ![self openWriter]) {
    [self complete:@{@"error": @"clip could not be opened"}];
    return;
  }
  dispatch_async(self.queue, ^{
    [self.session startRunning];
  });
  if (!self.watch) [self armFinish];
}

- (BOOL)sceneChanged:(CVImageBufferRef)image {
  CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();
  if (self.previousAt > 0 && now - self.previousAt < 0.5) return NO;
  NSData *grid = LuminanceGrid(image);
  if (!grid) return NO;
  BOOL changed = NO;
  if (self.previousGrid && self.previousAt > 0 && self.previousGrid.length == grid.length) {
    changed = MotionTriggered((const uint8_t *)self.previousGrid.bytes, (const uint8_t *)grid.bytes, (int)grid.length, now - self.previousAt);
  }
  self.previousGrid = grid;
  self.previousAt = now;
  return changed;
}

- (void)captureOutput:(AVCaptureOutput *)output didOutputSampleBuffer:(CMSampleBufferRef)sampleBuffer fromConnection:(AVCaptureConnection *)connection {
  if (self.finished || self.cancelled || !CMSampleBufferDataIsReady(sampleBuffer)) return;
  CVImageBufferRef image = CMSampleBufferGetImageBuffer(sampleBuffer);
  if (!image) return;
  if (self.watch && !self.started) {
    if (![self sceneChanged:image]) return;
    if (![self openWriter]) return;
  }
  if (!self.writer) return;
  if (!self.started) {
    int width = (int)CVPixelBufferGetWidth(image);
    int height = (int)CVPixelBufferGetHeight(image);
    if (width < 16 || height < 16) return;
    NSDictionary *settings = @{
      AVVideoCodecKey: AVVideoCodecTypeH264,
      AVVideoWidthKey: @(width),
      AVVideoHeightKey: @(height),
      AVVideoCompressionPropertiesKey: @{
        AVVideoAverageBitRateKey: @400000,
        AVVideoProfileLevelKey: AVVideoProfileLevelH264BaselineAutoLevel,
      },
    };
    AVAssetWriterInput *writerInput = [AVAssetWriterInput assetWriterInputWithMediaType:AVMediaTypeVideo outputSettings:settings];
    writerInput.expectsMediaDataInRealTime = YES;
    if (![self.writer canAddInput:writerInput]) return;
    [self.writer addInput:writerInput];
    self.writerInput = writerInput;
    if (![self.writer startWriting]) return;
    CMTime pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer);
    [self.writer startSessionAtSourceTime:pts];
    self.firstTime = pts;
    self.started = YES;
    self.began = CFAbsoluteTimeGetCurrent();
    if (self.watch) [self armFinish];
  }
  if (self.writerInput.readyForMoreMediaData) {
    [self.writerInput appendSampleBuffer:sampleBuffer];
  }
  CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();
  if (self.lastVision >= 0 && now - self.lastVision < 0.5) return;
  self.lastVision = now;
  [self readFrame:image];
}

- (void)readFrame:(CVImageBufferRef)image {
  VNDetectHumanRectanglesRequest *humans = [[VNDetectHumanRectanglesRequest alloc] init];
  VNRecognizeTextRequest *text = [[VNRecognizeTextRequest alloc] init];
  text.recognitionLevel = VNRequestTextRecognitionLevelFast;
  text.usesLanguageCorrection = NO;
  VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCVPixelBuffer:image orientation:kCGImagePropertyOrientationUp options:@{}];
  [handler performRequests:@[humans, text] error:nil];
  if (humans.results.count > 0) {
    int elapsed = (int)((CFAbsoluteTimeGetCurrent() - self.began) * 1000);
    [self.seenAtMs addObject:@(elapsed)];
  }
  for (VNRecognizedTextObservation *observation in text.results) {
    NSString *candidate = [[observation topCandidates:1] firstObject].string;
    if (candidate.length < 2 || candidate.length > 12) continue;
    if (![self.plateText containsObject:candidate] && self.plateText.count < 8) [self.plateText addObject:candidate];
  }
  CIImage *frame = [CIImage imageWithCVPixelBuffer:image];
  CIContext *context = [CIContext context];
  CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
  NSData *jpeg = [context JPEGRepresentationOfImage:frame colorSpace:space options:@{(id)kCGImageDestinationLossyCompressionQuality: @0.5}];
  CGColorSpaceRelease(space);
  if (jpeg.length > 0 && jpeg.length <= 1500000) self.still = jpeg;
}

- (void)finish {
  if (self.finished) return;
  self.finished = YES;
  [self.session stopRunning];
  if (self.cancelled) {
    if (self.path.length) [[NSFileManager defaultManager] removeItemAtPath:self.path error:nil];
    [self complete:@{@"stopped": @YES}];
    return;
  }
  if (!self.started || !self.writerInput) {
    [self complete:@{@"error": @"clip could not be opened"}];
    return;
  }
  [self.writerInput markAsFinished];
  [self.writer finishWritingWithCompletionHandler:^{
    if (self.cancelled) {
      [[NSFileManager defaultManager] removeItemAtPath:self.path error:nil];
      [self complete:@{@"stopped": @YES}];
      return;
    }
    NSData *video = [NSData dataWithContentsOfFile:self.path];
    [[NSFileManager defaultManager] removeItemAtPath:self.path error:nil];
    if (self.writer.status != AVAssetWriterStatusCompleted || video.length == 0) {
      [self complete:@{@"error": @"clip could not be opened"}];
      return;
    }
    [self complete:@{
      @"seconds": @(self.seconds),
      @"videoBase64": [video base64EncodedStringWithOptions:0],
      @"stillBase64": self.still ? [self.still base64EncodedStringWithOptions:0] : @"",
      @"seenAtMs": self.seenAtMs,
      @"plateText": self.plateText,
    }];
  }];
}

@end

static int ClampSeconds(const Napi::CallbackInfo &info) {
  int seconds = info[0].As<Napi::Number>().Int32Value();
  if (seconds < 1) seconds = 1;
  if (seconds > 15) seconds = 15;
  return seconds;
}

static void Begin(const Napi::CallbackInfo &info, BOOL watch) {
  Napi::Env env = info.Env();
  if (info.Length() < 2 || !info[0].IsNumber() || !info[1].IsFunction()) {
    Napi::TypeError::New(env, "captureSilent expects seconds and a callback").ThrowAsJavaScriptException();
    return;
  }
  int seconds = ClampSeconds(info);
  auto *held = new Napi::ThreadSafeFunction(Napi::ThreadSafeFunction::New(env, info[1].As<Napi::Function>(), "silent-camera", 0, 1));
  SilentRecorder *recorder = [[SilentRecorder alloc] initWithSeconds:seconds];
  recorder.watch = watch;
  if (watch) {
    SilentRecorder *previous = ActiveWatch;
    ActiveWatch = recorder;
    if (previous) [previous cancel];
  }
  [recorder start:^(NSDictionary *result) {
    if (watch && ActiveWatch == recorder) ActiveWatch = nil;
    Finish(*held, result);
    delete held;
  }];
}

static void CaptureSilent(const Napi::CallbackInfo &info) {
  Begin(info, NO);
}

static void WatchSilent(const Napi::CallbackInfo &info) {
  Begin(info, YES);
}

static void StopWatch(const Napi::CallbackInfo &) {
  if (ActiveWatch) [ActiveWatch cancel];
}

void RegisterCamera(Napi::Env env, Napi::Object exports) {
  exports.Set("captureSilent", Napi::Function::New(env, CaptureSilent));
  exports.Set("watchSilent", Napi::Function::New(env, WatchSilent));
  exports.Set("stopWatch", Napi::Function::New(env, StopWatch));
}
