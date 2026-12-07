#include <napi.h>
#include <CoreWLAN/CoreWLAN.h>
#include <CoreBluetooth/CoreBluetooth.h>
#include <CoreLocation/CoreLocation.h>
#include <AppKit/AppKit.h>
#include <condition_variable>
#include <mutex>
#include <string>

static Napi::ThreadSafeFunction tsfn;
static bool tsfnActive = false;
static const int kSampleBacklog = 8;
static std::mutex emitMutex;
static std::condition_variable emitCv;
static int jsBacklog = 0;
static int inflight = 0;
static bool emitOpen = true;

static void FinishEmit() {
  std::lock_guard<std::mutex> lock(emitMutex);
  if (inflight > 0) inflight -= 1;
  emitCv.notify_all();
}

static void OpenEmit() {
  std::lock_guard<std::mutex> lock(emitMutex);
  emitOpen = true;
  emitCv.notify_all();
}

static void CloseEmit() {
  std::lock_guard<std::mutex> lock(emitMutex);
  emitOpen = false;
  emitCv.notify_all();
}

static NSString *JsonString(id object) {
  if (!object || object == [NSNull null]) return @"null";
  NSData *data = [NSJSONSerialization dataWithJSONObject:object options:0 error:nil];
  if (!data) return @"{}";
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

static NSDictionary *NetworkJson(CWNetwork *network, NSMutableArray *remoteHits);
static void ReadElements(CWNetwork *network, NSMutableDictionary *json, NSMutableArray *remoteHits);
static NSArray *ByteList(const uint8_t *bytes, NSUInteger length);

static void Emit(NSDictionary *payload) {
  if (!tsfnActive) return;
  {
    std::unique_lock<std::mutex> lock(emitMutex);
    emitCv.wait(lock, [] { return !emitOpen || (jsBacklog < kSampleBacklog && inflight < kSampleBacklog); });
    if (!tsfnActive) return;
    inflight += 1;
  }
  if (!tsfnActive) {
    FinishEmit();
    return;
  }
  std::string *copy = new std::string(JsonString(payload).UTF8String);
  auto callback = [](Napi::Env env, Napi::Function js, std::string *value) {
    try {
      js.Call({Napi::String::New(env, *value)});
    } catch (...) {
      delete value;
      FinishEmit();
      return;
    }
    delete value;
    FinishEmit();
  };
  if (tsfn.NonBlockingCall(copy, callback) != napi_ok) {
    if (!tsfnActive) {
      delete copy;
      FinishEmit();
      return;
    }
    tsfn.BlockingCall(copy, callback);
  }
}

static int FrequencyFor(NSInteger channel, CWChannelBand band) {
  if (band == kCWChannelBand2GHz) {
    if (channel == 14) return 2484;
    if (channel >= 1 && channel <= 13) return 2407 + (int)channel * 5;
  } else if (band == kCWChannelBand5GHz) {
    return 5000 + (int)channel * 5;
  } else if (band == kCWChannelBand6GHz) {
    if (channel == 2) return 5935;
    return 5950 + (int)channel * 5;
  }
  return 0;
}

static NSString *BandName(CWChannelBand band) {
  if (band == kCWChannelBand2GHz) return @"2.4";
  if (band == kCWChannelBand5GHz) return @"5";
  if (band == kCWChannelBand6GHz) return @"6";
  return @"unknown";
}

static int WidthMhz(CWChannelWidth width) {
  switch (width) {
    case kCWChannelWidth40MHz: return 40;
    case kCWChannelWidth80MHz: return 80;
    case kCWChannelWidth160MHz: return 160;
    default: return 20;
  }
}

static BOOL LocallyAdministered(NSString *address) {
  unsigned value = 0;
  NSScanner *scanner = [NSScanner scannerWithString:[address substringToIndex:2]];
  [scanner scanHexInt:&value];
  return (value & 0x02) != 0;
}

static BOOL Matches(NSString *address, NSString *expression) {
  NSRegularExpression *pattern = [NSRegularExpression regularExpressionWithPattern:expression options:NSRegularExpressionCaseInsensitive error:nil];
  return [pattern numberOfMatchesInString:address options:0 range:NSMakeRange(0, address.length)] == 1;
}

static BOOL MacAddress(NSString *address) {
  return Matches(address, @"^[0-9a-f]{2}(:[0-9a-f]{2}){5}$");
}

static BOOL DeviceKey(NSString *address) {
  return MacAddress(address) || Matches(address, @"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");
}

static NSString *FullUuid(CBUUID *uuid) {
  NSString *text = uuid.UUIDString.lowercaseString;
  if (text.length == 4) return [NSString stringWithFormat:@"0000%@-0000-1000-8000-00805f9b34fb", text];
  if (text.length == 8) return [NSString stringWithFormat:@"%@-0000-1000-8000-00805f9b34fb", text];
  return text;
}

static BOOL LocationGranted(CLAuthorizationStatus status) {
  return status == kCLAuthorizationStatusAuthorizedAlways;
}

static BOOL BluetoothGranted(void) {
  return [CBManager authorization] == CBManagerAuthorizationAllowedAlways;
}

static BOOL AsksFor(NSString *status, NSString *permission) {
  return [status rangeOfString:permission].location != NSNotFound;
}

@interface RadioScanner : NSObject <CBCentralManagerDelegate, CLLocationManagerDelegate>
@property(nonatomic, strong) CBCentralManager *central;
@property(nonatomic, strong) CLLocationManager *locationManager;
@property(nonatomic, strong) CLLocation *location;
@property(nonatomic, strong) NSNumber *referenceAltitude;
@property(nonatomic, strong) NSMutableDictionary<NSString *, NSDictionary *> *adverts;
@property(nonatomic, strong) NSMutableArray *bleRemote;
@property(nonatomic, strong) dispatch_source_t timer;
@property(nonatomic, strong) dispatch_queue_t scanQueue;
@property(nonatomic, assign) BOOL active;
@property(nonatomic, assign) BOOL scanning;
@property(nonatomic, assign) BOOL askedBluetooth;
@property(nonatomic, assign) BOOL openedBluetoothSettings;
@property(nonatomic, assign) BOOL locationUpdates;
@property(nonatomic, assign) BOOL locationRequestOpen;
@property(nonatomic, assign) int periodMs;
- (void)startScanning;
- (void)stop;
- (void)setPeriod:(int)ms;
- (void)promptLocation;
- (void)requestFreshLocation;
- (NSDictionary *)freshFix;
- (NSString *)locationStatus;
- (NSDictionary *)joinedNetwork;
@end

static BOOL SimulatedFix(CLLocation *fix) {
  if (@available(macOS 12.0, *)) {
    CLLocationSourceInformation *info = fix.sourceInformation;
    return info != nil && info.isSimulatedBySoftware;
  }
  return NO;
}

static BOOL UsableFix(CLLocation *fix) {
  if (!fix || SimulatedFix(fix)) return NO;
  NSTimeInterval age = -[fix.timestamp timeIntervalSinceNow];
  return age >= 0 && age <= 5.0 && fix.horizontalAccuracy >= 0 && fix.horizontalAccuracy <= 50.0;
}

@implementation RadioScanner

- (instancetype)init {
  self = [super init];
  if (!self) return nil;
  _adverts = [NSMutableDictionary dictionary];
  _bleRemote = [NSMutableArray array];
  _periodMs = 3000;
  _scanQueue = dispatch_queue_create("com.wifimapping.scan", DISPATCH_QUEUE_SERIAL);
  dispatch_async(dispatch_get_main_queue(), ^{
    self.central = [[CBCentralManager alloc] initWithDelegate:self queue:dispatch_get_main_queue() options:@{
      CBCentralManagerOptionShowPowerAlertKey: @NO,
    }];
    self.locationManager = [[CLLocationManager alloc] init];
    self.locationManager.delegate = self;
    self.locationManager.desiredAccuracy = kCLLocationAccuracyBest;
  });
  return self;
}

- (void)startScanning {
  OpenEmit();
  self.active = YES;
  self.referenceAltitude = nil;
  self.askedBluetooth = NO;
  self.openedBluetoothSettings = NO;
  dispatch_async(dispatch_get_main_queue(), ^{
    [self ensureRadios];
    [self beginLocationUpdates];
    if (self.central.state == CBManagerStatePoweredOn) {
      [self.central scanForPeripheralsWithServices:nil options:@{CBCentralManagerScanOptionAllowDuplicatesKey: @YES}];
    }
  });
  dispatch_queue_t queue = self.scanQueue;
  if (!queue) return;
  dispatch_source_t existing = self.timer;
  if (existing) {
    dispatch_source_cancel(existing);
    self.timer = nil;
  }
  dispatch_async(queue, ^{
    [self scanOnce];
  });
  dispatch_source_t timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, queue);
  self.timer = timer;
  dispatch_source_set_timer(timer, dispatch_time(DISPATCH_TIME_NOW, (int64_t)self.periodMs * NSEC_PER_MSEC), (uint64_t)self.periodMs * NSEC_PER_MSEC, 50 * NSEC_PER_MSEC);
  __weak RadioScanner *weakSelf = self;
  dispatch_source_set_event_handler(timer, ^{
    [weakSelf scanOnce];
  });
  dispatch_resume(timer);
}

- (void)stop {
  CloseEmit();
  self.active = NO;
  self.referenceAltitude = nil;
  dispatch_source_t timer = self.timer;
  self.timer = nil;
  if (timer) dispatch_source_cancel(timer);
  dispatch_async(dispatch_get_main_queue(), ^{
    [self.central stopScan];
    [self endLocationUpdates];
  });
  dispatch_queue_t queue = self.scanQueue;
  if (!queue) return;
  // Runs after an in-flight scanOnce on this queue, so its payload is emitted first.
  // Release stays off the JavaScript thread because that emit calls back onto it.
  dispatch_async(queue, ^{
    if (!tsfnActive) return;
    Emit(@{ @"stopped": @YES });
    if (!tsfnActive) return;
    tsfn.Release();
    tsfnActive = false;
  });
}

- (void)setPeriod:(int)ms {
  if (ms < 100) ms = 100;
  self.periodMs = ms;
  if (!self.timer) return;
  dispatch_source_set_timer(self.timer, dispatch_time(DISPATCH_TIME_NOW, (int64_t)ms * NSEC_PER_MSEC), (uint64_t)ms * NSEC_PER_MSEC, 50 * NSEC_PER_MSEC);
}

- (void)scanOnce {
  if (!self.active || self.scanning) return;
  self.scanning = YES;
  NSDictionary *payload = nil;
  @try {
    payload = [self collect];
  } @catch (NSException *exception) {
    payload = @{
      @"wifiOn": @NO,
      @"bluetoothOn": @NO,
      @"cellOn": @NO,
      @"networks": @[],
      @"devices": @[],
      @"cells": @[],
      @"message": exception.reason ?: @"Wi-Fi scan failed.",
    };
  }
  self.scanning = NO;
  if (payload) Emit(payload);
}

- (NSDictionary *)collect {
  __block BOOL bluetoothOn = NO;
  __block BOOL locationAllowed = NO;
  __block NSString *status = @"Scanning nearby networks.";
  void (^readRadios)(void) = ^{
    bluetoothOn = self.central.state == CBManagerStatePoweredOn;
    CLAuthorizationStatus authorization = self.locationManager.authorizationStatus;
    locationAllowed = LocationGranted(authorization);
    status = [self statusMessage];
  };
  if ([NSThread isMainThread]) readRadios();
  else dispatch_sync(dispatch_get_main_queue(), readRadios);
  CWInterface *iface = [CWWiFiClient sharedWiFiClient].interface;
  BOOL wifiOn = iface.powerOn;
  NSArray *devices = [self takeDevices];
  if (!iface || !wifiOn) {
    return @{
      @"wifiOn": @NO,
      @"bluetoothOn": @(bluetoothOn),
      @"cellOn": @NO,
      @"networks": @[],
      @"devices": devices,
      @"cells": @[],
      @"remoteHits": @[],
      @"bleRemote": [self takeBleRemote],
      @"message": @"Wi-Fi is off.",
    };
  }
  NSError *error = nil;
  NSSet<CWNetwork *> *found = [iface scanForNetworksWithSSID:nil includeHidden:YES error:&error];
  if (!found) {
    return @{
      @"wifiOn": @YES,
      @"bluetoothOn": @(bluetoothOn),
      @"cellOn": @NO,
      @"networks": @[],
      @"devices": devices,
      @"cells": @[],
      @"remoteHits": @[],
      @"bleRemote": [self takeBleRemote],
      @"message": error.localizedDescription ?: @"Wi-Fi scan failed.",
    };
  }
  NSMutableArray *networks = [NSMutableArray array];
  NSMutableArray *remoteHits = [NSMutableArray array];
  for (CWNetwork *network in found) {
    NSDictionary *entry = NetworkJson(network, remoteHits);
    if (entry) [networks addObject:entry];
  }
  if (networks.count == 0) {
    status = locationAllowed
      ? @"No Wi-Fi networks were found."
      : [NSString stringWithFormat:@"macOS hid %lu networks. Allow Location for Observer.to to show names and addresses.", (unsigned long)found.count];
  }
  if (!BluetoothGranted() && !AsksFor(status, @"Allow Location") && [status isEqualToString:@"Scanning nearby networks."]) {
    status = @"Allow Bluetooth for Observer.to to read nearby advertisements.";
  }
  [self promptForStatus:status];
  NSMutableDictionary *payload = [@{
    @"wifiOn": @YES,
    @"bluetoothOn": @(bluetoothOn),
    @"cellOn": @NO,
    @"networks": networks,
    @"devices": devices,
    @"cells": @[],
    @"remoteHits": remoteHits,
    @"bleRemote": [self takeBleRemote],
    @"message": status,
  } mutableCopy];
  CWChannel *tuned = iface.wlanChannel;
  if (tuned) {
    payload[@"interfaceBand"] = BandName(tuned.channelBand);
    payload[@"interfaceChannel"] = @(tuned.channelNumber);
  }
  if ([iface respondsToSelector:@selector(noiseMeasurement)]) payload[@"interfaceNoise"] = @(iface.noiseMeasurement);
  [self addLocation:payload];
  return payload;
}

- (NSDictionary *)joinedNetwork {
  CWInterface *iface = [CWWiFiClient sharedWiFiClient].interface;
  if (!iface || !iface.powerOn) return nil;
  NSString *ssid = iface.ssid;
  NSString *bssid = iface.bssid.lowercaseString;
  NSMutableDictionary *json = [NSMutableDictionary dictionary];
  if (ssid.length) json[@"ssid"] = ssid;
  if (bssid.length && MacAddress(bssid)) json[@"bssid"] = bssid;
  return json.count ? json : nil;
}

- (NSString *)statusMessage {
  CLAuthorizationStatus status = self.locationManager.authorizationStatus;
  if (status == kCLAuthorizationStatusDenied || status == kCLAuthorizationStatusRestricted || status == kCLAuthorizationStatusNotDetermined) {
    return @"Scanning. Allow Location to record where networks were heard.";
  }
  return @"Scanning nearby networks.";
}

- (void)ensureRadios {
  if (!self.locationManager) {
    self.locationManager = [[CLLocationManager alloc] init];
    self.locationManager.delegate = self;
    self.locationManager.desiredAccuracy = kCLLocationAccuracyBest;
  }
  if (!self.central) {
    self.central = [[CBCentralManager alloc] initWithDelegate:self queue:dispatch_get_main_queue() options:@{
      CBCentralManagerOptionShowPowerAlertKey: @NO,
    }];
  }
}

- (void)openPrivacyPane:(NSString *)anchor {
  NSString *link = [NSString stringWithFormat:@"x-apple.systempreferences:com.apple.preference.security?%@", anchor];
  NSURL *url = [NSURL URLWithString:link];
  if (!url) return;
  [[NSWorkspace sharedWorkspace] openURL:url configuration:[NSWorkspaceOpenConfiguration configuration] completionHandler:nil];
}

- (void)openLocationSettings {
  NSURL *modern = [NSURL URLWithString:@"x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_LocationServices"];
  if (!modern) {
    [self openPrivacyPane:@"Privacy_LocationServices"];
    return;
  }
  __weak RadioScanner *weakSelf = self;
  [[NSWorkspace sharedWorkspace] openURL:modern configuration:[NSWorkspaceOpenConfiguration configuration] completionHandler:^(NSRunningApplication *application, NSError *error) {
    if (application && !error) return;
    dispatch_async(dispatch_get_main_queue(), ^{
      [weakSelf openPrivacyPane:@"Privacy_LocationServices"];
    });
  }];
}

- (void)askForLocationAuthorization {
  [self ensureRadios];
  CLAuthorizationStatus status = self.locationManager.authorizationStatus;
  if (LocationGranted(status)) return;
  if (status == kCLAuthorizationStatusNotDetermined) {
    [self.locationManager requestWhenInUseAuthorization];
    return;
  }
  [self openLocationSettings];
}

- (void)promptLocation {
  void (^ask)(void) = ^{
    [self ensureRadios];
    [NSApp activateIgnoringOtherApps:YES];
    dispatch_async(dispatch_get_main_queue(), ^{
      [self askForLocationAuthorization];
    });
  };
  if ([NSThread isMainThread]) ask();
  else dispatch_async(dispatch_get_main_queue(), ask);
}

- (NSString *)locationStatus {
  __block NSString *value = @"not-determined";
  void (^read)(void) = ^{
    [self ensureRadios];
    CLAuthorizationStatus status = self.locationManager.authorizationStatus;
    if (LocationGranted(status)) value = @"granted";
    else if (status == kCLAuthorizationStatusDenied) value = @"denied";
    else if (status == kCLAuthorizationStatusRestricted) value = @"restricted";
    else value = @"not-determined";
  };
  if ([NSThread isMainThread]) read();
  else dispatch_sync(dispatch_get_main_queue(), read);
  return value;
}

- (void)promptBluetoothOnMain {
  [self ensureRadios];
  CBManagerAuthorization auth = [CBManager authorization];
  if (auth == CBManagerAuthorizationAllowedAlways) {
    self.openedBluetoothSettings = NO;
    return;
  }
  if (auth == CBManagerAuthorizationNotDetermined) {
    if (self.askedBluetooth) return;
    self.askedBluetooth = YES;
    [NSApp activateIgnoringOtherApps:YES];
    [self.central stopScan];
    self.central = [[CBCentralManager alloc] initWithDelegate:self queue:dispatch_get_main_queue() options:@{
      CBCentralManagerOptionShowPowerAlertKey: @NO,
    }];
    return;
  }
  if (self.openedBluetoothSettings) return;
  self.openedBluetoothSettings = YES;
  [NSApp activateIgnoringOtherApps:YES];
  [self openPrivacyPane:@"Privacy_Bluetooth"];
}

- (void)promptForStatus:(NSString *)status {
  if (!AsksFor(status, @"Allow Bluetooth")) return;
  dispatch_async(dispatch_get_main_queue(), ^{
    [self promptBluetoothOnMain];
  });
}

- (void)beginLocationUpdates {
  if (![NSThread isMainThread]) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self beginLocationUpdates];
    });
    return;
  }
  @try {
    [self ensureRadios];
    if (!self.locationManager) return;
    [self.locationManager startUpdatingLocation];
    self.locationUpdates = YES;
    // startUpdatingLocation cancels an outstanding one-shot request.
    self.locationRequestOpen = NO;
  } @catch (NSException *exception) {
    (void)exception;
  }
}

- (void)endLocationUpdates {
  if (![NSThread isMainThread]) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self endLocationUpdates];
    });
    return;
  }
  if (!self.locationManager) {
    self.locationUpdates = NO;
    self.locationRequestOpen = NO;
    return;
  }
  @try {
    [self.locationManager stopUpdatingLocation];
    self.locationUpdates = NO;
    self.locationRequestOpen = NO;
  } @catch (NSException *exception) {
    (void)exception;
  }
}

- (void)requestFreshLocation {
  if (![NSThread isMainThread]) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self requestFreshLocation];
    });
    return;
  }
  // requestLocation raises NSInternalInconsistencyException if continuous updates
  // are running or another one-shot is outstanding. AppKit then aborts the process.
  if (self.locationUpdates || self.locationRequestOpen) return;
  @try {
    [self ensureRadios];
    if (!self.locationManager) return;
    // Creating the manager can deliver an authorization callback that starts updates.
    if (self.locationUpdates || self.locationRequestOpen) return;
    if (!LocationGranted(self.locationManager.authorizationStatus)) return;
    self.locationRequestOpen = YES;
    [self.locationManager requestLocation];
  } @catch (NSException *exception) {
    (void)exception;
  }
}

- (void)forgetLocation {
  @synchronized (self) {
    self.location = nil;
  }
  [self requestFreshLocation];
}

- (NSDictionary *)freshFix {
  CLLocation *fix = nil;
  @synchronized (self) {
    fix = self.location;
  }
  if (!UsableFix(fix)) return nil;
  NSTimeInterval age = -[fix.timestamp timeIntervalSinceNow];
  return @{
    @"lat": @(fix.coordinate.latitude),
    @"lon": @(fix.coordinate.longitude),
    @"accuracy": @(fix.horizontalAccuracy),
    @"locationAgeMs": @(age * 1000.0),
  };
}

- (void)addLocation:(NSMutableDictionary *)payload {
  CLLocation *fix = nil;
  @synchronized (self) {
    fix = self.location;
  }
  if (!UsableFix(fix)) return;
  NSTimeInterval age = -[fix.timestamp timeIntervalSinceNow];
  payload[@"lat"] = @(fix.coordinate.latitude);
  payload[@"lon"] = @(fix.coordinate.longitude);
  payload[@"locationAgeMs"] = @(age * 1000.0);
  if (fix.horizontalAccuracy >= 0) payload[@"accuracy"] = @(fix.horizontalAccuracy);
  if (fix.verticalAccuracy >= 0) {
    payload[@"altitudeM"] = @(fix.altitude);
    payload[@"verticalAccuracyM"] = @(fix.verticalAccuracy);
    if (!self.referenceAltitude) self.referenceAltitude = @(fix.altitude);
    payload[@"relativeM"] = @(fix.altitude - self.referenceAltitude.doubleValue);
  }
  if (fix.speed >= 0) payload[@"speedMps"] = @(fix.speed);
}

- (NSArray *)takeDevices {
  NSArray *devices;
  @synchronized (self.adverts) {
    devices = self.adverts.allValues;
    [self.adverts removeAllObjects];
  }
  return devices ?: @[];
}

- (NSArray *)takeBleRemote {
  NSArray *rows;
  @synchronized (self.bleRemote) {
    rows = [self.bleRemote copy];
    [self.bleRemote removeAllObjects];
  }
  return rows ?: @[];
}

- (void)centralManagerDidUpdateState:(CBCentralManager *)central {
  if (central.state == CBManagerStatePoweredOn && self.active) {
    [central scanForPeripheralsWithServices:nil options:@{CBCentralManagerScanOptionAllowDuplicatesKey: @YES}];
  }
}

- (void)centralManager:(CBCentralManager *)central didDiscoverPeripheral:(CBPeripheral *)peripheral advertisementData:(NSDictionary<NSString *, id> *)advertisementData RSSI:(NSNumber *)RSSI {
  (void)central;
  NSString *address = peripheral.identifier.UUIDString.lowercaseString;
  if (!DeviceKey(address)) return;
  id name = advertisementData[CBAdvertisementDataLocalNameKey];
  id tx = advertisementData[CBAdvertisementDataTxPowerLevelKey];
  NSMutableArray *uuids = [NSMutableArray array];
  for (CBUUID *uuid in advertisementData[CBAdvertisementDataServiceUUIDsKey]) {
    [uuids addObject:FullUuid(uuid)];
  }
  NSString *addressType = MacAddress(address) && !LocallyAdministered(address) ? @"public" : @"random";
  NSMutableDictionary *device = [@{
    @"address": address,
    @"addressType": addressType,
    @"rssi": RSSI ?: @0,
    @"serviceUuids": uuids,
  } mutableCopy];
  device[@"name"] = [name isKindOfClass:[NSString class]] && [name length] ? name : [NSNull null];
  if ([tx isKindOfClass:[NSNumber class]] && [tx intValue] != 127) device[@"txPower"] = tx;
  else device[@"txPower"] = [NSNull null];
  @synchronized (self.adverts) {
    self.adverts[address] = device;
  }
  NSDictionary *serviceData = advertisementData[CBAdvertisementDataServiceDataKey];
  if (![serviceData isKindOfClass:[NSDictionary class]]) return;
  for (id key in serviceData) {
    if (![key isKindOfClass:[CBUUID class]]) continue;
    NSString *text = ((CBUUID *)key).UUIDString.lowercaseString;
    if (![text isEqualToString:@"fffa"] && ![text hasPrefix:@"0000fffa"]) continue;
    id value = serviceData[key];
    if (![value isKindOfClass:[NSData class]]) continue;
    NSData *data = value;
    if (data.length < 25 || data.length > 400) continue;
    NSArray *bytes = ByteList((const uint8_t *)data.bytes, data.length);
    @synchronized (self.bleRemote) {
      if (self.bleRemote.count < 64) [self.bleRemote addObject:bytes];
    }
  }
}

- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
  (void)manager;
  if (LocationGranted(self.locationManager.authorizationStatus) && self.active) [self beginLocationUpdates];
}

- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
  (void)manager;
  self.locationRequestOpen = NO;
  CLLocation *latest = locations.lastObject;
  if (!latest || SimulatedFix(latest)) {
    if (latest && SimulatedFix(latest)) {
      @synchronized (self) {
        self.location = nil;
      }
    }
    return;
  }
  @synchronized (self) {
    self.location = latest;
  }
}

- (void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {
  (void)manager;
  // kCLErrorLocationUnknown while continuous updates are running means the service is still trying.
  if (self.locationUpdates && error.code == kCLErrorLocationUnknown) return;
  self.locationRequestOpen = NO;
}

@end

static RadioScanner *SharedScanner() {
  static RadioScanner *scanner = nil;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    scanner = [[RadioScanner alloc] init];
  });
  return scanner;
}

static NSArray *ByteList(const uint8_t *bytes, NSUInteger length) {
  NSMutableArray *out = [NSMutableArray arrayWithCapacity:length];
  for (NSUInteger index = 0; index < length; index++) [out addObject:@(bytes[index])];
  return out;
}

static NSDictionary *NetworkJson(CWNetwork *network, NSMutableArray *remoteHits) {
  NSString *bssid = network.bssid.lowercaseString;
  if (!bssid.length || !MacAddress(bssid)) return nil;
  CWChannel *channel = network.wlanChannel;
  int frequency = channel ? FrequencyFor(channel.channelNumber, channel.channelBand) : 0;
  NSInteger channelNumber = channel ? channel.channelNumber : 0;
  NSString *band = channel ? BandName(channel.channelBand) : @"unknown";
  int width = channel ? WidthMhz(channel.channelWidth) : 20;
  NSMutableArray *types = [NSMutableArray array];
  NSMutableArray *caps = [NSMutableArray array];
  auto add = [&](CWSecurity security, NSString *type, NSString *cap) {
    if ([network supportsSecurity:security]) {
      if (type.length) [types addObject:type];
      if (cap.length) [caps addObject:cap];
    }
  };
  add(kCWSecurityWPA3Enterprise, @"EAP", @"WPA3-ENT");
  add(kCWSecurityWPA3Personal, @"SAE", @"WPA3 SAE");
  add(kCWSecurityWPA3Transition, @"SAE", @"WPA3 SAE WPA2");
  add(kCWSecurityWPA2Enterprise, @"EAP", @"WPA2 EAP");
  add(kCWSecurityWPAEnterprise, @"EAP", @"WPA EAP");
  add(kCWSecurityEnterprise, @"EAP", @"ENTERPRISE");
  add(kCWSecurityWPAEnterpriseMixed, @"EAP", @"WPA EAP");
  add(kCWSecurityWPA2Personal, @"PSK", @"WPA2");
  add(kCWSecurityWPAPersonal, @"PSK", @"WPA");
  add(kCWSecurityWPAPersonalMixed, @"PSK", @"WPA WPA2");
  add(kCWSecurityPersonal, @"PSK", @"WPA2");
  add(kCWSecurityOWE, @"OWE", @"OWE");
  add(kCWSecurityOWETransition, @"OWE", @"OWE");
  add(kCWSecurityWEP, @"WEP", @"WEP");
  add(kCWSecurityDynamicWEP, @"WEP", @"WEP");
  if (!types.count) [types addObject:@"OPEN"];
  NSString *country = network.countryCode.length ? network.countryCode : nil;
  NSMutableDictionary *json = [@{
    @"ssid": network.ssid ?: @"",
    @"bssid": bssid,
    @"rssi": @(network.rssiValue),
    @"frequencyMhz": @(frequency),
    @"channel": @(channelNumber),
    @"band": band,
    @"channelWidthMhz": @(width),
    @"centerFreq0": @(frequency),
    @"centerFreq1": @0,
    @"wifiStandard": @"unknown",
    @"capabilities": [caps componentsJoinedByString:@" "],
    @"securityTypes": types,
    @"passpoint": @NO,
    @"responder80211mc": @NO,
    @"responder80211az": @NO,
    @"twtResponder": @NO,
    @"secureHeLtf": @NO,
    @"rangingFrameProtection": @NO,
    @"apMldMac": [NSNull null],
    @"apMloLinkId": [NSNull null],
    @"affiliatedLinks": @[],
    @"operatorName": [NSNull null],
    @"venueName": [NSNull null],
    @"countryCode": country ?: (id)[NSNull null],
    @"maxRateMbps": [NSNull null],
    @"stationCount": [NSNull null],
    @"channelUtilization": [NSNull null],
    @"admissionCapacity": [NSNull null],
    @"vendorOuis": @[],
    @"noiseDbm": [NSNull null],
  } mutableCopy];
  if ([network respondsToSelector:@selector(noiseMeasurement)]) json[@"noiseDbm"] = @(network.noiseMeasurement);
  ReadElements(network, json, remoteHits);
  return json;
}

static void ReadElements(CWNetwork *network, NSMutableDictionary *json, NSMutableArray *remoteHits) {
  SEL selector = NSSelectorFromString(@"informationElementData");
  if (![network respondsToSelector:selector]) return;
  NSMethodSignature *signature = [network methodSignatureForSelector:selector];
  if (!signature) return;
  NSInvocation *invocation = [NSInvocation invocationWithMethodSignature:signature];
  invocation.target = network;
  invocation.selector = selector;
  [invocation invoke];
  __unsafe_unretained NSData *data = nil;
  [invocation getReturnValue:&data];
  if (![data isKindOfClass:[NSData class]] || data.length < 7) return;
  const uint8_t *bytes = (const uint8_t *)data.bytes;
  NSUInteger offset = 0;
  NSMutableArray *ouis = [NSMutableArray array];
  while (offset + 2 <= data.length) {
    uint8_t elementId = bytes[offset];
    uint8_t length = bytes[offset + 1];
    if (offset + 2 + length > data.length) break;
    if (elementId == 11 && length >= 5) {
      const uint8_t *body = bytes + offset + 2;
      uint16_t stations = (uint16_t)body[0] | ((uint16_t)body[1] << 8);
      json[@"stationCount"] = @(stations);
      json[@"channelUtilization"] = @(body[2]);
      json[@"admissionCapacity"] = @((uint16_t)body[3] | ((uint16_t)body[4] << 8));
    } else if (elementId == 221 && length >= 3) {
      const uint8_t *body = bytes + offset + 2;
      if (ouis.count < 16) {
        NSString *oui = [NSString stringWithFormat:@"%02x:%02x:%02x", body[0], body[1], body[2]];
        if (![ouis containsObject:oui]) [ouis addObject:oui];
      }
      if (length >= 4 && body[0] == 0xFA && body[1] == 0x0B && body[2] == 0xBC && body[3] == 0x0D) {
        [remoteHits addObject:@{
          @"band": json[@"band"] ?: @"",
          @"channel": json[@"channel"] ?: @0,
          @"widthMhz": json[@"channelWidthMhz"] ?: @20,
          @"rssi": json[@"rssi"] ?: @0,
          @"bytes": ByteList(bytes + offset, 2 + length),
        }];
      }
    }
    offset += 2 + length;
  }
  if (ouis.count > 0) json[@"vendorOuis"] = ouis;
}

static void Start(const Napi::CallbackInfo &info) {
  Napi::Env env = info.Env();
  if (info.Length() < 1 || !info[0].IsFunction()) {
    Napi::TypeError::New(env, "start expects a callback").ThrowAsJavaScriptException();
    return;
  }
  Napi::ThreadSafeFunction created = Napi::ThreadSafeFunction::New(env, info[0].As<Napi::Function>(), "scan", 0, 1);
  RadioScanner *scanner = SharedScanner();
  if (!tsfnActive) {
    tsfn = created;
    tsfnActive = true;
    [scanner startScanning];
    return;
  }
  [scanner stop];
  dispatch_async(scanner.scanQueue, ^{
    tsfn = created;
    tsfnActive = true;
    [scanner startScanning];
  });
}

static void Stop(const Napi::CallbackInfo &) {
  [SharedScanner() stop];
}

static void SetPeriod(const Napi::CallbackInfo &info) {
  int ms = info.Length() ? info[0].As<Napi::Number>().Int32Value() : 3000;
  [SharedScanner() setPeriod:ms];
}

static void SetBacklog(const Napi::CallbackInfo &info) {
  int count = info.Length() ? info[0].As<Napi::Number>().Int32Value() : 0;
  std::lock_guard<std::mutex> lock(emitMutex);
  jsBacklog = count < 0 ? 0 : count;
  emitCv.notify_all();
}

static void PromptLocation(const Napi::CallbackInfo &) {
  [SharedScanner() promptLocation];
}

static void RequestLocation(const Napi::CallbackInfo &) {
  [SharedScanner() requestFreshLocation];
}

static Napi::Value FreshFix(const Napi::CallbackInfo &info) {
  NSDictionary *fix = [SharedScanner() freshFix];
  if (!fix) return info.Env().Null();
  Napi::Object result = Napi::Object::New(info.Env());
  result.Set("lat", Napi::Number::New(info.Env(), [fix[@"lat"] doubleValue]));
  result.Set("lon", Napi::Number::New(info.Env(), [fix[@"lon"] doubleValue]));
  result.Set("accuracy", Napi::Number::New(info.Env(), [fix[@"accuracy"] doubleValue]));
  result.Set("locationAgeMs", Napi::Number::New(info.Env(), [fix[@"locationAgeMs"] doubleValue]));
  return result;
}

static void ForgetLocation(const Napi::CallbackInfo &) {
  [SharedScanner() forgetLocation];
}

static Napi::Value LocationStatus(const Napi::CallbackInfo &info) {
  return Napi::String::New(info.Env(), [SharedScanner() locationStatus].UTF8String);
}

static Napi::Value JoinedNetwork(const Napi::CallbackInfo &info) {
  NSDictionary *joined = [SharedScanner() joinedNetwork];
  if (!joined) return info.Env().Null();
  Napi::Object result = Napi::Object::New(info.Env());
  id ssid = joined[@"ssid"];
  id bssid = joined[@"bssid"];
  if ([ssid isKindOfClass:[NSString class]]) result.Set("ssid", Napi::String::New(info.Env(), [(NSString *)ssid UTF8String]));
  if ([bssid isKindOfClass:[NSString class]]) result.Set("bssid", Napi::String::New(info.Env(), [(NSString *)bssid UTF8String]));
  return result;
}

void RegisterCamera(Napi::Env env, Napi::Object exports);

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  RegisterCamera(env, exports);
  exports.Set("start", Napi::Function::New(env, Start));
  exports.Set("stop", Napi::Function::New(env, Stop));
  exports.Set("setPeriod", Napi::Function::New(env, SetPeriod));
  exports.Set("setBacklog", Napi::Function::New(env, SetBacklog));
  exports.Set("promptLocation", Napi::Function::New(env, PromptLocation));
  exports.Set("requestLocation", Napi::Function::New(env, RequestLocation));
  exports.Set("freshFix", Napi::Function::New(env, FreshFix));
  exports.Set("forgetLocation", Napi::Function::New(env, ForgetLocation));
  exports.Set("locationStatus", Napi::Function::New(env, LocationStatus));
  exports.Set("joinedNetwork", Napi::Function::New(env, JoinedNetwork));
  return exports;
}

NODE_API_MODULE(scanner, Init)
