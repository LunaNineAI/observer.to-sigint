#include <napi.h>
#import <AVFoundation/AVFoundation.h>
#import <CoreImage/CoreImage.h>
#import <Vision/Vision.h>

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

@interface SilentRecorder : NSObject <AVCaptureVideoDataOutputSampleBufferDelegate>
@property(nonatomic, strong) AVCaptureSession *session;
@property(nonatomic, strong) AVAssetWriter *writer;
@property(nonatomic, strong) AVAssetWriterInput *writerInput;
@property(nonatomic, strong) dispatch_queue_t queue;
@property(nonatomic, strong) NSMutableArray<NSNumber *> *seenAtMs;
@property(nonatomic, strong) NSMutableArray<NSString *> *plateText;
@property(nonatomic, strong) NSData *still;
@property(nonatomic, assign) BOOL started;
@property(nonatomic, assign) BOOL finished;
@property(nonatomic, assign) int seconds;
@property(nonatomic, assign) CFAbsoluteTime began;
@property(nonatomic, assign) CFTimeInterval lastVision;
@property(nonatomic, strong) NSString *path;
@property(nonatomic, assign) CMTime firstTime;
@end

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
  return self;
}

- (void)start:(void (^)(NSDictionary *result))done {
  AVCaptureDevice *device = [AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo];
  if (!device) {
    done(@{@"error": @"camera is unavailable"});
    return;
  }
  NSError *error = nil;
  AVCaptureDeviceInput *input = [AVCaptureDeviceInput deviceInputWithDevice:device error:&error];
  if (!input) {
    done(@{@"error": @"camera is unavailable"});
    return;
  }
  AVCaptureSession *session = [[AVCaptureSession alloc] init];
  session.sessionPreset = AVCaptureSessionPreset1280x720;
  if (![session canAddInput:input]) {
    done(@{@"error": @"camera is unavailable"});
    return;
  }
  [session addInput:input];
  AVCaptureVideoDataOutput *output = [[AVCaptureVideoDataOutput alloc] init];
  output.videoSettings = @{(__bridge NSString *)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_420YpCbCr8BiPlanarFullRange)};
  output.alwaysDiscardsLateVideoFrames = YES;
  [output setSampleBufferDelegate:self queue:self.queue];
  if (![session canAddOutput:output]) {
    done(@{@"error": @"camera is unavailable"});
    return;
  }
  [session addOutput:output];
  for (AVCaptureInput *existing in session.inputs) {
    for (AVCaptureInputPort *port in existing.ports) {
      if ([port.mediaType isEqualToString:AVMediaTypeAudio]) {
        done(@{@"error": @"audio is not recorded"});
        return;
      }
    }
  }
  self.session = session;
  NSString *path = [NSTemporaryDirectory() stringByAppendingPathComponent:[NSString stringWithFormat:@"%@.mp4", NSUUID.UUID.UUIDString]];
  self.path = path;
  [[NSFileManager defaultManager] removeItemAtPath:path error:nil];
  AVAssetWriter *writer = [AVAssetWriter assetWriterWithURL:[NSURL fileURLWithPath:path] fileType:AVFileTypeMPEG4 error:&error];
  if (!writer) {
    done(@{@"error": @"clip could not be opened"});
    return;
  }
  self.writer = writer;
  dispatch_async(self.queue, ^{
    [session startRunning];
  });
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)self.seconds * NSEC_PER_SEC), self.queue, ^{
    [self finish:done];
  });
}

- (void)captureOutput:(AVCaptureOutput *)output didOutputSampleBuffer:(CMSampleBufferRef)sampleBuffer fromConnection:(AVCaptureConnection *)connection {
  if (self.finished || !CMSampleBufferDataIsReady(sampleBuffer)) return;
  CVImageBufferRef image = CMSampleBufferGetImageBuffer(sampleBuffer);
  if (!image) return;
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

- (void)finish:(void (^)(NSDictionary *result))done {
  if (self.finished) return;
  self.finished = YES;
  [self.session stopRunning];
  if (!self.started || !self.writerInput) {
    done(@{@"error": @"clip could not be opened"});
    return;
  }
  [self.writerInput markAsFinished];
  [self.writer finishWritingWithCompletionHandler:^{
    NSData *video = [NSData dataWithContentsOfFile:self.path];
    [[NSFileManager defaultManager] removeItemAtPath:self.path error:nil];
    if (self.writer.status != AVAssetWriterStatusCompleted || video.length == 0) {
      done(@{@"error": @"clip could not be opened"});
      return;
    }
    done(@{
      @"seconds": @(self.seconds),
      @"videoBase64": [video base64EncodedStringWithOptions:0],
      @"stillBase64": self.still ? [self.still base64EncodedStringWithOptions:0] : @"",
      @"seenAtMs": self.seenAtMs,
      @"plateText": self.plateText,
    });
  }];
}

@end

static void CaptureSilent(const Napi::CallbackInfo &info) {
  Napi::Env env = info.Env();
  if (info.Length() < 2 || !info[0].IsNumber() || !info[1].IsFunction()) {
    Napi::TypeError::New(env, "captureSilent expects seconds and a callback").ThrowAsJavaScriptException();
    return;
  }
  int seconds = info[0].As<Napi::Number>().Int32Value();
  if (seconds < 1) seconds = 1;
  if (seconds > 15) seconds = 15;
  auto *held = new Napi::ThreadSafeFunction(Napi::ThreadSafeFunction::New(env, info[1].As<Napi::Function>(), "silent-camera", 0, 1));
  SilentRecorder *recorder = [[SilentRecorder alloc] initWithSeconds:seconds];
  [recorder start:^(NSDictionary *result) {
    Finish(*held, result);
    delete held;
  }];
}

void RegisterCamera(Napi::Env env, Napi::Object exports) {
  exports.Set("captureSilent", Napi::Function::New(env, CaptureSilent));
}
