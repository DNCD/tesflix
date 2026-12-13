# Builds tc-chiaki against chiaki-ng's library (only the library: no GUI, CLI,
# tests or decoders). CHIAKI_SRC points at a chiaki-ng checkout.
cmake_minimum_required(VERSION 3.16)
project(tc-chiaki C CXX)

set(CHIAKI_ENABLE_GUI OFF CACHE BOOL "" FORCE)
set(CHIAKI_ENABLE_CLI OFF CACHE BOOL "" FORCE)
set(CHIAKI_ENABLE_TESTS OFF CACHE BOOL "" FORCE)
set(CHIAKI_ENABLE_SETSU OFF CACHE STRING "" FORCE)
set(CHIAKI_ENABLE_STEAMDECK_NATIVE OFF CACHE STRING "" FORCE)
set(CHIAKI_ENABLE_STEAM_SHORTCUT OFF CACHE BOOL "" FORCE)
set(CHIAKI_ENABLE_FFMPEG_DECODER OFF CACHE STRING "" FORCE)
set(CHIAKI_ENABLE_PI_DECODER OFF CACHE STRING "" FORCE)
set(CHIAKI_ENABLE_SPEEX OFF CACHE STRING "" FORCE)
set(CHIAKI_GUI_ENABLE_SDL_GAMECONTROLLER OFF CACHE BOOL "" FORCE)

add_subdirectory(${CHIAKI_SRC} chiaki EXCLUDE_FROM_ALL)

add_executable(tc-chiaki tc-chiaki.c)
target_link_libraries(tc-chiaki chiaki-lib)
install(TARGETS tc-chiaki RUNTIME DESTINATION bin)
