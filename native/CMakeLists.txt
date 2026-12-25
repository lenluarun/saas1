cmake_minimum_required(VERSION 3.22)
set(BM_RELEASE_VERSION "1.0.0" CACHE STRING "Lenlu BM release version")
if(NOT BM_RELEASE_VERSION MATCHES "^[1-9][0-9]*[.][0-9][.][0-9]$")
  message(FATAL_ERROR "Expected y.x.n with one digit each for x and n")
endif()
project(LenluBM VERSION ${BM_RELEASE_VERSION} LANGUAGES CXX)
math(EXPR BM_BUILD_NUMBER "${PROJECT_VERSION_MAJOR} * 100 + ${PROJECT_VERSION_MINOR} * 10 + ${PROJECT_VERSION_PATCH}")
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
find_package(Qt6 6.8 REQUIRED COMPONENTS Widgets Network Svg Multimedia)
include(FetchContent)
set(ZXING_EXAMPLES OFF CACHE BOOL "")
set(ZXING_WRITERS OFF CACHE STRING "")
set(BUILD_SHARED_LIBS OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
FetchContent_Declare(zxing
    GIT_REPOSITORY https://github.com/zxing-cpp/zxing-cpp.git
    GIT_TAG d6068bcebeb8fd9f0d35a99b00d202be86a14dbe)
FetchContent_MakeAvailable(zxing)
qt_standard_project_setup()
qt_add_executable(LenluBM main.cpp)
target_link_libraries(LenluBM PRIVATE Qt6::Widgets Qt6::Network Qt6::Svg Qt6::Multimedia ZXing::ZXing)
if(IOS)
  # Use AVFoundation for the native camera. The static Qt SDK's default
  # FFmpeg plugin requires external libav archives that aren't in the kit.
  qt_import_plugins(LenluBM INCLUDE_BY_TYPE multimedia Qt6::QDarwinMediaPlugin)
endif()
target_compile_definitions(LenluBM PRIVATE BM_VERSION="${PROJECT_VERSION}")
if(MSVC)
  target_compile_options(LenluBM PRIVATE /utf-8)
endif()
option(BM_INTEGRATION_TEST "Local-only UI harness" OFF)
if(BM_INTEGRATION_TEST)
  target_compile_definitions(LenluBM PRIVATE BM_INTEGRATION_TEST)
endif()
# Feature artwork and integration templates are mounted from authenticated Qt resources.
set(ICONS icons/alerts.svg icons/logout.svg icons/menu.svg icons/panel.svg icons/refresh.svg
          icons/right.svg icons/scanner.svg icons/search.svg icons/store.svg icons/theme.svg)
qt_add_resources(LenluBM assets PREFIX "/" FILES DM-Sans.ttf DM-Sans-Bold.ttf Barlow-800.ttf Barlow-900.ttf terms.txt ${ICONS})
qt_add_resources(LenluBM icon PREFIX "/" BASE "../public" FILES ../public/icon-192.png ../public/brand/lenlu-groups-lockup.svg)
set_target_properties(LenluBM PROPERTIES
  WIN32_EXECUTABLE TRUE MACOSX_BUNDLE TRUE
  MACOSX_BUNDLE_BUNDLE_NAME "Lenlu BM"
  MACOSX_BUNDLE_GUI_IDENTIFIER "me.lenlu.bm"
  MACOSX_BUNDLE_BUNDLE_VERSION "${BM_BUILD_NUMBER}"
  MACOSX_BUNDLE_SHORT_VERSION_STRING "${PROJECT_VERSION}"
  XCODE_ATTRIBUTE_INFOPLIST_KEY_NSCameraUsageDescription "Scan tickets and product barcodes in your workspace."
  XCODE_ATTRIBUTE_TARGETED_DEVICE_FAMILY "1,2"
  XCODE_ATTRIBUTE_PRODUCT_BUNDLE_IDENTIFIER "me.lenlu.bm")
if(ANDROID)
  set_target_properties(LenluBM PROPERTIES
    QT_ANDROID_PACKAGE_NAME "me.lenlu.bm"
    QT_ANDROID_APP_NAME "Lenlu BM"
    QT_ANDROID_VERSION_CODE "${BM_BUILD_NUMBER}"
    QT_ANDROID_VERSION_NAME "${PROJECT_VERSION}"
    QT_ANDROID_MIN_SDK_VERSION 28
    QT_ANDROID_SDK_BUILD_TOOLS_REVISION "35.0.0"
    QT_ANDROID_TARGET_SDK_VERSION 35
    QT_ANDROID_PACKAGE_SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/android")
  include("${ANDROID_OPENSSL}/android_openssl.cmake")
  add_android_openssl_libraries(LenluBM)
endif()
