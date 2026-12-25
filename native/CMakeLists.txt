cmake_minimum_required(VERSION 3.22)
project(LenluBM VERSION 1.0.0 LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
find_package(Qt6 6.8 REQUIRED COMPONENTS Widgets Network Svg)
qt_standard_project_setup()
qt_add_executable(LenluBM main.cpp)
target_link_libraries(LenluBM PRIVATE Qt6::Widgets Qt6::Network Qt6::Svg)
target_compile_definitions(LenluBM PRIVATE BM_VERSION="${PROJECT_VERSION}")
if(MSVC)
  target_compile_options(LenluBM PRIVATE /utf-8)
endif()
option(BM_INTEGRATION_TEST "Local-only UI harness" OFF)
if(BM_INTEGRATION_TEST)
  target_compile_definitions(LenluBM PRIVATE BM_INTEGRATION_TEST)
endif()
file(GLOB ICONS CONFIGURE_DEPENDS RELATIVE "${CMAKE_CURRENT_SOURCE_DIR}" "icons/*.svg")
qt_add_resources(LenluBM assets PREFIX "/" FILES DM-Sans.ttf DM-Sans-Bold.ttf Barlow-800.ttf Barlow-900.ttf terms.txt ${ICONS})
qt_add_resources(LenluBM icon PREFIX "/" BASE "../public" FILES ../public/icon-192.png ../public/brand/lenlu-groups-lockup.svg)
set_target_properties(LenluBM PROPERTIES
  WIN32_EXECUTABLE TRUE MACOSX_BUNDLE TRUE
  MACOSX_BUNDLE_BUNDLE_NAME "Lenlu BM"
  MACOSX_BUNDLE_GUI_IDENTIFIER "me.lenlu.bm"
  MACOSX_BUNDLE_BUNDLE_VERSION 1
  MACOSX_BUNDLE_SHORT_VERSION_STRING "${PROJECT_VERSION}"
  XCODE_ATTRIBUTE_TARGETED_DEVICE_FAMILY "1,2"
  XCODE_ATTRIBUTE_PRODUCT_BUNDLE_IDENTIFIER "me.lenlu.bm")
if(ANDROID)
  set_target_properties(LenluBM PROPERTIES
    QT_ANDROID_PACKAGE_NAME "me.lenlu.bm"
    QT_ANDROID_APP_NAME "Lenlu BM"
    QT_ANDROID_VERSION_CODE 1
    QT_ANDROID_VERSION_NAME "${PROJECT_VERSION}"
    QT_ANDROID_MIN_SDK_VERSION 28
    QT_ANDROID_SDK_BUILD_TOOLS_REVISION "35.0.0"
    QT_ANDROID_TARGET_SDK_VERSION 35
    QT_ANDROID_PACKAGE_SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/android")
  include("${ANDROID_OPENSSL}/android_openssl.cmake")
  add_android_openssl_libraries(LenluBM)
endif()
