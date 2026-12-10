#include "../../common/status-publisher.h"
#include <cassert>
#include <iostream>
int main() {
    using namespace orfio::status;
    Publisher p;
    Frame f{};
    std::array<uint8_t, 8> a{{0,1,2,3,4,5,6,7}}, b{{8,9,10,11,12,13,14,15}};
    assert(!p.begin("bad\"id", a));
    assert(!p.due(100));
    assert(p.begin("gate-01", a));
    std::cout << gateTopic << '\t' << p.will() << '\n';
    assert(!p.heartbeat(100, f));
    p.connected(100);
    assert(p.heartbeat(100, f));
    std::cout << gateTopic << '\t' << f.data() << '\n';
    assert(!p.heartbeat(5099, f));
    assert(p.heartbeat(5100, f));
    std::cout << gateTopic << '\t' << f.data() << '\n';
    p.close();
    assert(!p.heartbeat(20000, f));
    assert(p.begin("hall-01", b));
    std::cout << hallTopic << '\t' << p.will() << '\n';
    p.connected(0x100000001ULL);
    assert(p.heartbeat(0x100000001ULL, f));
    std::cout << hallTopic << '\t' << f.data() << '\n';
    assert(p.heartbeat(0x100004000ULL, f));
    std::cout << hallTopic << '\t' << f.data() << '\n';
}
