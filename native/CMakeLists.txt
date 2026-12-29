cmake_minimum_required(VERSION 3.22)
set(BM_RELEASE_VERSION "1.0.0" CACHE STRING "Lenlu BM release version")
if(NOT BM_RELEASE_VERSION MATCHES "^[1-9][0-9]*[.][0-9][.][0-9]$")
  message(FATAL_ERROR "Expected y.x.n with one digit each for x and n")
endif()
project(LenluBM VERSION ${BM_RELEASE_VERSION} LANGUAGES C CXX)
math(EXPR BM_BUILD_NUMBER "${PROJECT_VERSION_MAJOR} * 100 + ${PROJECT_VERSION_MINOR} * 10 + ${PROJECT_VERSION_PATCH}")
option(BM_INTEGRATION_TEST "Local-only UI harness" OFF)
set(default_edition "cloud")
if(BM_INTEGRATION_TEST OR "$ENV{BM_LOCAL_STAGE}" STREQUAL "1")
  set(default_edition "sheets")
endif()
set(BM_EDITION "${default_edition}" CACHE STRING "Workspace storage edition")
set_property(CACHE BM_EDITION PROPERTY STRINGS cloud local sheets)
if(BM_EDITION STREQUAL "local")
  set(bm_label "Lenlu BM Local")
  set(bm_package "me.lenlu.bm.local")
elseif(BM_EDITION STREQUAL "cloud")
  set(bm_label "Lenlu BM Cloud")
  set(bm_package "me.lenlu.bm.cloud")
elseif(BM_EDITION STREQUAL "sheets" AND (BM_INTEGRATION_TEST OR "$ENV{BM_LOCAL_STAGE}" STREQUAL "1"))
  set(bm_label "Lenlu BM")
  set(bm_package "me.lenlu.bm")
else()
  message(FATAL_ERROR "Choose cloud or local. The original sheets build is for isolated tests only.")
endif()
if("$ENV{BM_LOCAL_STAGE}" STREQUAL "1" AND NOT BM_EDITION STREQUAL "sheets")
  message(FATAL_ERROR "Use a separate directory for the existing simulator")
endif()
file(GENERATE OUTPUT "${CMAKE_BINARY_DIR}/bm-edition.txt" CONTENT "${BM_EDITION}\n")
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
find_package(Qt6 6.8 REQUIRED COMPONENTS Widgets Network Svg Multimedia Concurrent)
include(FetchContent)
if(POLICY CMP0135)
  cmake_policy(SET CMP0135 NEW)
endif()
set(ZXING_EXAMPLES OFF CACHE BOOL "")
set(ZXING_WRITERS OLD)
set(BUILD_SHARED_LIBS OFF)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
FetchContent_Declare(zxing
    URL https://codeload.github.com/zxing-cpp/zxing-cpp/tar.gz/d6068bcebeb8fd9f0d35a99b00d202be86a14dbe
    URL_HASH SHA256=67a58db28ba01234f9692d89f1c7c67cf4cb1cbc6d3c3784352951cdabee5847)
FetchContent_Declare(monocypher
    URL https://codeload.github.com/LoupVaillant/Monocypher/tar.gz/0d85f98c9d9b0227e42cf795cb527dff372b40a4
    URL_HASH SHA256=7339f8a4729d5339ad6df61ba11937f8d5d163ba5a49edf5fdf3d8717b73d1a9)
FetchContent_MakeAvailable(monocypher)
FetchContent_MakeAvailable(zxing)
qt_standard_project_setup()
qt_add_executable(LenluBM main.cpp ${monocypher_SOURCE_DIR}/src/monocypher.c)
target_include_directories(LenluBM PRIVATE ${monocypher_SOURCE_DIR}/src)
target_link_libraries(LenluBM PRIVATE Qt6::Widgets Qt6::Network Qt6::Svg Qt6::Multimedia Qt6::Concurrent ZXing::ZXing)
if(WIN32)
  target_link_libraries(LenluBM PRIVATE winspool crypt32)
endif()
if(APPLE)
  enable_language(OBJCXX)
  target_sources(LenluBM PRIVATE ios-device.mm)
  target_link_libraries(LenluBM PRIVATE "-framework Foundation" "-framework Security")
endif()
if(IOS)
  target_link_libraries(LenluBM PRIVATE "-framework UIKit")
  # Qt reads the usage key from the plist at configure time to link the
  # permission plugin. Xcode's INFOPLIST_KEY alone does not reach this file.
  set_target_properties(LenluBM PROPERTIES MACOSX_BUNDLE_INFO_PLIST "${CMAKE_CURRENT_SOURCE_DIR}/Info.plist.in")
  # Use AVFoundation for the native camera. The static Qt SDK's default
  # FFmpeg plugin requires external libav archives that aren't in the kit.
  qt_import_plugins(LenluBM INCLUDE_BY_TYPE multimedia Qt6::QDarwinMediaPlugin)
endif()
target_compile_definitions(LenluBM PRIVATE BM_VERSION="${PROJECT_VERSION}"
  BM_EDITION="${BM_EDITION}" BM_APP_ID="${bm_package}" BM_APP_NAME="${bm_label}")
if(BM_EDITION STREQUAL "local")
  target_compile_definitions(LenluBM PRIVATE BM_DEVICE_ONLY)
endif()
if(MSVC)
  target_compile_options(LenluBM PRIVATE /utf-8 /bigobj)
  target_compile_definitions(LenluBM PRIVATE NOMINMAX)
endif()
if(BM_INTEGRATION_TEST)
  target_compile_definitions(LenluBM PRIVATE BM_INTEGRATION_TEST)
elseif("$ENV{BM_LOCAL_STAGE}" STREQUAL "1")
  target_compile_definitions(LenluBM PRIVATE BM_LOCAL_STAGE)
elseif(NOT ANDROID AND NOT IOS)
  target_compile_definitions(LenluBM PRIVATE BM_OGD_DESKTOP)
  target_sources(LenluBM PRIVATE ${monocypher_SOURCE_DIR}/src/optional/monocypher-ed25519.c)
  target_include_directories(LenluBM PRIVATE ${monocypher_SOURCE_DIR}/src/optional)
endif()
# Feature artwork and integration templates are mounted from authenticated Qt resources.
set(ICONS icons/alerts.svg icons/logout.svg icons/menu.svg icons/panel.svg icons/refresh.svg
          icons/right.svg icons/scanner.svg icons/search.svg icons/store.svg icons/theme.svg)
qt_add_resources(LenluBM assets PREFIX "/" FILES DM-Sans.ttf DM-Sans-Bold.ttf Barlow-800.ttf Barlow-900.ttf terms.txt ${ICONS})
qt_add_resources(LenluBM icon PREFIX "/" BASE "../public" FILES ../public/icon-192.png ../public/brand/lenlu-groups-lockup.svg)
set_target_properties(LenluBM PROPERTIES
  WIN32_EXECUTABLE TRUE MACOSX_BUNDLE TRUE
  MACOSX_BUNDLE_BUNDLE_NAME "${bm_label}"
  MACOSX_BUNDLE_GUI_IDENTIFIER "${bm_package}"
  MACOSX_BUNDLE_BUNDLE_VERSION "${BM_BUILD_NUMBER}"
  MACOSX_BUNDLE_SHORT_VERSION_STRING "${PROJECT_VERSION}"
  XCODE_ATTRIBUTE_TARGETED_DEVICE_FAMILY "1,2"
  XCODE_ATTRIBUTE_PRODUCT_BUNDLE_IDENTIFIER "${bm_package}")
if(ANDROID)
  # Scanning uses Android's camera directly. Exclude the optional FFmpeg
  # backend and its libavformat dependency from the deployed plugin set.
  qt_import_plugins(LenluBM INCLUDE_BY_TYPE multimedia Qt6::QAndroidMediaPlugin)
  set(bm_android_source "${CMAKE_CURRENT_SOURCE_DIR}/android")
  set(bm_android_source "${CMAKE_CURRENT_BINARY_DIR}/edition-android")
  file(GLOB_RECURSE assets CONFIGURE_DEPENDS RELATIVE "${CMAKE_CURRENT_SOURCE_DIR}/android" android/res/* android/src/*)
  foreach(asset IN LISTS assets)
    configure_file("android/${asset}" "${bm_android_source}/${asset}" COPYONLY)
  endforeach()
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/android/AndroidManifest.xml")
  file(READ "${CMAKE_CURRENT_SOURCE_DIR}/android/AndroidManifest.xml" manifest)
  set(network_policy "")
  if("$ENV{BM_LOCAL_STAGE}" STREQUAL "1" AND NOT BM_INTEGRATION_TEST)
    set(bm_package "me.lenlu.bm.localtest")
    set(bm_label "Lenlu BM (Local Test)")
    configure_file(local-network.xml "${bm_android_source}/res/xml/local_network.xml" COPYONLY)
    set(network_policy " android:networkSecurityConfig=\"@xml/local_network\"")
  endif()
  string(REPLACE "package=\"me.lenlu.bm\"" "package=\"${bm_package}\"" manifest "${manifest}")
  string(REPLACE "android:label=\"Lenlu BM\"" "android:label=\"${bm_label}\"${network_policy}" manifest "${manifest}")
  file(WRITE "${bm_android_source}/AndroidManifest.xml" "${manifest}")
  set_target_properties(LenluBM PROPERTIES
    QT_ANDROID_PACKAGE_NAME "${bm_package}"
    QT_ANDROID_APP_NAME "${bm_label}"
    QT_ANDROID_VERSION_CODE "${BM_BUILD_NUMBER}"
    QT_ANDROID_VERSION_NAME "${PROJECT_VERSION}"
    QT_ANDROID_MIN_SDK_VERSION 28
    QT_ANDROID_SDK_BUILD_TOOLS_REVISION "35.0.0"
    QT_ANDROID_TARGET_SDK_VERSION 35
    QT_ANDROID_PACKAGE_SOURCE_DIR "${bm_android_source}")
  include("${ANDROID_OPENSSL}/android_openssl.cmake")
  add_android_openssl_libraries(LenluBM)
endif()

# Only production desktop builds have a distributable OGD package.
if(NOT BM_INTEGRATION_TEST AND NOT "$ENV{BM_LOCAL_STAGE}" STREQUAL "1" AND NOT IOS AND NOT ANDROID)
  file(GENERATE OUTPUT "${CMAKE_BINARY_DIR}/ogd-version.txt" CONTENT "${PROJECT_VERSION}\n")
  if(UNIX AND NOT APPLE)
    set_target_properties(LenluBM PROPERTIES INSTALL_RPATH "$ORIGIN/../lib")
    install(TARGETS LenluBM RUNTIME DESTINATION bin COMPONENT desktop)
    install(PROGRAMS installer/LenluBM DESTINATION . COMPONENT desktop)
    install(FILES ../public/icon-512.png DESTINATION . RENAME LenluBM.png COMPONENT desktop)
    install(FILES terms.txt ../public/DM-Sans-LICENSE.txt DESTINATION Notices COMPONENT desktop)
    install(DIRECTORY Notices/ DESTINATION Notices COMPONENT desktop)

  endif()
  option(BM_TEST_OGD "Build the standalone desktop license tests" OFF)
  if(BM_TEST_OGD)
    add_executable(ogd-test ogd-test.cpp ${monocypher_SOURCE_DIR}/src/monocypher.c
                   ${monocypher_SOURCE_DIR}/src/optional/monocypher-ed25519.c)
    target_include_directories(ogd-test PRIVATE ${monocypher_SOURCE_DIR}/src ${monocypher_SOURCE_DIR}/src/optional)
    target_compile_definitions(ogd-test PRIVATE BM_VERSION="${PROJECT_VERSION}" BM_EDITION="${BM_EDITION}")
    target_link_libraries(ogd-test PRIVATE Qt6::Widgets Qt6::Network)
  endif()
endif()
