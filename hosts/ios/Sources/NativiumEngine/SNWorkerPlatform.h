#pragma once

#import "SNEngine.h"

#include <NativiumCore/nativium_workers.hpp>

#include <memory>

std::shared_ptr<nativium::WorkerPlatform> SNMakeWorkerPlatform(NSString *baseURL, NSString *files,
                                                               id<SNEngineDelegate> _Nullable delegate);
