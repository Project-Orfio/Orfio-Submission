#include <cassert>
#include <cstdio>
#include "bench_sample.h"

int main() {
    BenchSample sample;
    sample.taps = 1;
    sample.sensors[0].distance = 555;
    sample.sensors[0].valid = true;
    sample.sensors[0].zone = orfio::Zone::occupied;
    char frame[320];
    const int length = sample.format(frame, sizeof(frame), 3, 250, false);
    assert(length > 0 && static_cast<std::size_t>(length) < sizeof(frame));
    std::fputs(frame, stdout);
}
