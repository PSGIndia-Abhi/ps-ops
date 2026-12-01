# Install script for directory: C:/Users/abhip/ps-ops-platform-stable/client-app/node_modules/react-native/ReactAndroid/cmake-utils/default-app-setup

# Set the install prefix
if(NOT DEFINED CMAKE_INSTALL_PREFIX)
  set(CMAKE_INSTALL_PREFIX "C:/Program Files (x86)/appmodules")
endif()
string(REGEX REPLACE "/$" "" CMAKE_INSTALL_PREFIX "${CMAKE_INSTALL_PREFIX}")

# Set the install configuration name.
if(NOT DEFINED CMAKE_INSTALL_CONFIG_NAME)
  if(BUILD_TYPE)
    string(REGEX REPLACE "^[^A-Za-z0-9_]+" ""
           CMAKE_INSTALL_CONFIG_NAME "${BUILD_TYPE}")
  else()
    set(CMAKE_INSTALL_CONFIG_NAME "RelWithDebInfo")
  endif()
  message(STATUS "Install configuration: \"${CMAKE_INSTALL_CONFIG_NAME}\"")
endif()

# Set the component getting installed.
if(NOT CMAKE_INSTALL_COMPONENT)
  if(COMPONENT)
    message(STATUS "Install component: \"${COMPONENT}\"")
    set(CMAKE_INSTALL_COMPONENT "${COMPONENT}")
  else()
    set(CMAKE_INSTALL_COMPONENT)
  endif()
endif()

# Install shared libraries without execute permission?
if(NOT DEFINED CMAKE_INSTALL_SO_NO_EXE)
  set(CMAKE_INSTALL_SO_NO_EXE "0")
endif()

# Is this installation the result of a crosscompile?
if(NOT DEFINED CMAKE_CROSSCOMPILING)
  set(CMAKE_CROSSCOMPILING "TRUE")
endif()

# Set path to fallback-tool for dependency-resolution.
if(NOT DEFINED CMAKE_OBJDUMP)
  set(CMAKE_OBJDUMP "C:/Users/abhip/AppData/Local/Android/Sdk/ndk/27.1.12297006/toolchains/llvm/prebuilt/windows-x86_64/bin/llvm-objdump.exe")
endif()

if(NOT CMAKE_INSTALL_LOCAL_ONLY)
  # Include the install script for each subdirectory.
  include("C:/Users/abhip/ps-ops-platform-stable/client-app/android/app/.cxx/RelWithDebInfo/1z1e3g2u/armeabi-v7a/rndocumentpickerCGen_autolinked_build/cmake_install.cmake")
  include("C:/Users/abhip/ps-ops-platform-stable/client-app/android/app/.cxx/RelWithDebInfo/1z1e3g2u/armeabi-v7a/RNFBAppTurboModules_autolinked_build/cmake_install.cmake")
  include("C:/Users/abhip/ps-ops-platform-stable/client-app/android/app/.cxx/RelWithDebInfo/1z1e3g2u/armeabi-v7a/RNFBMessagingTurboModules_autolinked_build/cmake_install.cmake")
  include("C:/Users/abhip/ps-ops-platform-stable/client-app/android/app/.cxx/RelWithDebInfo/1z1e3g2u/armeabi-v7a/ReactNativeBlobUtilSpec_autolinked_build/cmake_install.cmake")
  include("C:/Users/abhip/ps-ops-platform-stable/client-app/android/app/.cxx/RelWithDebInfo/1z1e3g2u/armeabi-v7a/rngesturehandler_codegen_autolinked_build/cmake_install.cmake")
  include("C:/Users/abhip/ps-ops-platform-stable/client-app/android/app/.cxx/RelWithDebInfo/1z1e3g2u/armeabi-v7a/RNImagePickerSpec_autolinked_build/cmake_install.cmake")
  include("C:/Users/abhip/ps-ops-platform-stable/client-app/android/app/.cxx/RelWithDebInfo/1z1e3g2u/armeabi-v7a/RNKeychainSpec_autolinked_build/cmake_install.cmake")
  include("C:/Users/abhip/ps-ops-platform-stable/client-app/android/app/.cxx/RelWithDebInfo/1z1e3g2u/armeabi-v7a/safeareacontext_autolinked_build/cmake_install.cmake")
  include("C:/Users/abhip/ps-ops-platform-stable/client-app/android/app/.cxx/RelWithDebInfo/1z1e3g2u/armeabi-v7a/rnscreens_autolinked_build/cmake_install.cmake")
  include("C:/Users/abhip/ps-ops-platform-stable/client-app/android/app/.cxx/RelWithDebInfo/1z1e3g2u/armeabi-v7a/rnsvg_autolinked_build/cmake_install.cmake")

endif()

string(REPLACE ";" "\n" CMAKE_INSTALL_MANIFEST_CONTENT
       "${CMAKE_INSTALL_MANIFEST_FILES}")
if(CMAKE_INSTALL_LOCAL_ONLY)
  file(WRITE "C:/Users/abhip/ps-ops-platform-stable/client-app/android/app/.cxx/RelWithDebInfo/1z1e3g2u/armeabi-v7a/install_local_manifest.txt"
     "${CMAKE_INSTALL_MANIFEST_CONTENT}")
endif()
if(CMAKE_INSTALL_COMPONENT)
  if(CMAKE_INSTALL_COMPONENT MATCHES "^[a-zA-Z0-9_.+-]+$")
    set(CMAKE_INSTALL_MANIFEST "install_manifest_${CMAKE_INSTALL_COMPONENT}.txt")
  else()
    string(MD5 CMAKE_INST_COMP_HASH "${CMAKE_INSTALL_COMPONENT}")
    set(CMAKE_INSTALL_MANIFEST "install_manifest_${CMAKE_INST_COMP_HASH}.txt")
    unset(CMAKE_INST_COMP_HASH)
  endif()
else()
  set(CMAKE_INSTALL_MANIFEST "install_manifest.txt")
endif()

if(NOT CMAKE_INSTALL_LOCAL_ONLY)
  file(WRITE "C:/Users/abhip/ps-ops-platform-stable/client-app/android/app/.cxx/RelWithDebInfo/1z1e3g2u/armeabi-v7a/${CMAKE_INSTALL_MANIFEST}"
     "${CMAKE_INSTALL_MANIFEST_CONTENT}")
endif()
