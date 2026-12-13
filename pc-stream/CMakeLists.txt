# Builds tc-moonlight against moonlight-common-c (static, OpenSSL for crypto).
# MLC_SRC points at a moonlight-common-c checkout with its submodules (enet, nanors).
cmake_minimum_required(VERSION 3.16)
project(tc-moonlight C CXX)

set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(MLC_COMMIT "unknown" CACHE STRING "moonlight-common-c commit, reported by tc-moonlight params")
add_subdirectory(${MLC_SRC} moonlight-common-c EXCLUDE_FROM_ALL)

find_package(Threads REQUIRED)
add_executable(tc-moonlight tc-moonlight.c)
target_compile_options(tc-moonlight PRIVATE -Wall -Wextra)
target_compile_definitions(tc-moonlight PRIVATE MLC_COMMIT="${MLC_COMMIT}")
target_link_libraries(tc-moonlight moonlight-common-c Threads::Threads)
install(TARGETS tc-moonlight RUNTIME DESTINATION bin)
