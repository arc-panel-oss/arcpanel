"""The inline checks of func/main.sh: addresses, networks, netmasks, lists and DNS types."""

import source

TOOL = ["check"]
MAIN = "func/main.sh"
CODE = {
    "ip4": source.inline(MAIN, "is_ip_format_valid"),
    "ip6": source.inline(MAIN, "is_ipv6_format_valid"),
    "ip": source.inline(MAIN, "is_ip46_format_valid"),
    "ip4-cidr": source.inline(MAIN, "is_ipv4_cidr_format_valid"),
    "ip6-cidr": source.inline(MAIN, "is_ipv6_cidr_format_valid"),
    "ip-cidr": source.inline(MAIN, "is_ip_cidr_format_valid"),
    "key-ips": source.inline(MAIN, "is_access_key_ips_format_valid"),
    "in-key-list": source.inline(MAIN, "is_ip_in_access_key_list"),
    "netmask": source.inline(MAIN, "is_netmask_format_valid"),
    "dns-type": source.heredoc(MAIN, "is_dns_type_format_valid"),
}
V4 = [
    "192.0.2.1", "0.0.0.0", "255.255.255.255", "256.1.1.1", "1.2.3", "1.2.3.4.5", "01.2.3.4", "1.2.3.00", "1.2.3.",
    ".1.2.3", "1..2.3", " 1.2.3.4", "1.2.3.4 ", "1.2.3.4\n", "1.2.3.4a", "+1.2.3.4", "0x1.2.3.4", "1.2.3.0004",
    "3232235777", "", "-h", "--", "-dmemory_limit=1", "\u0661.2.3.4", b"1.2.3.\xff",
]
V6 = [
    "::", "::1", "1::", "2001:db8::1", "2001:DB8::a", "1:2:3:4:5:6:7:8", "1:2:3:4:5:6:7", "1:2:3:4:5:6:7:8:9",
    "1::2:3:4:5:6:7", "1::2:3:4:5:6:7:8", "1:2:3:4:5:6:7::", "::2:3:4:5:6:7:8", ":1:2:3:4:5:6:7", "1:2:3:4:5:6:7:",
    ":", ":::", "1:::2", "1::2::3", "12345::", "g::", "::ffff:192.0.2.1", "::192.0.2.1", "::192.0.2.01",
    "1:2:3:4:5:6:192.0.2.1", "1:2:3:4:5:192.0.2.1", "1:2:3:4:5:6:7:192.0.2.1", "192.0.2.1::", "::1.2.3", ":1.2.3.4",
    "1::1.2.3.4:5", "fe80::1%eth0", "[::1]", "::1 ", "::1\n", "00001::", "0001::", "1:2:3:4::5:6:192.0.2.1",
]
NETS = [
    "", "0", "8", "32", "33", "128", "129", "-1", "+8", "08", "8.0", "1e1", " 8", "8 ", "8a", "a", "0x8", "99999999999999999999",
    "255.255.255.0", "8/8", "1.5", "32.5", ".5", "\t", "12a", "2x", "8\n",
]
LISTS = [
    "192.0.2.1", "192.0.2.0/24", "192.0.2.0/24,2001:db8::/32", "192.0.2.1,192.0.2.1", "192.0.2.1,", ",", "192.0.2.1, 192.0.2.2",
    "192.0.2.1/33", "::/0,0.0.0.0/0", "::1/129", "192.0.2.1/", "192.0.2.1/8/8", "192.0.2.1/08",
    ",".join(f"192.0.2.{i}" for i in range(20)), ",".join(f"192.0.2.{i}" for i in range(21)),
]


def command(args):
    kind = args[0].decode()
    return ["-r", CODE[kind], "--", *args[1:]]


def cases():
    def case(kind, *values):
        return {"name": f"{kind} {values}", "args": [kind, *values]}

    for value in dict.fromkeys(V4 + V6):
        for kind in ("ip4", "ip6", "ip", "ip4-cidr", "ip6-cidr", "ip-cidr", "key-ips"):
            yield case(kind, value)
    for net in NETS:
        for kind, ip in (("ip4-cidr", "192.0.2.0"), ("ip6-cidr", "2001:db8::"), ("ip-cidr", "192.0.2.0"), ("ip-cidr", "::")):
            yield case(kind, f"{ip}/{net}")
    for value in LISTS[1:]:
        yield case("key-ips", value)
    for ip in ("192.0.2.1", "192.0.3.1", "2001:db8::1", "2001:db9::1", "::ffff:192.0.2.1", "::", "", "no", "192.0.2.01"):
        for value in LISTS[:3] + LISTS[8:9] + ["192.0.2.0/23", "2001:db8::/31", "192.0.2.1/32", "", "no"]:
            yield case("in-key-list", ip, value)
    for value in (
        "255.255.255.0", "255.255.0.0", "0.0.0.0", "128.0.0.0", "255.255.255.256", "255.0.255.0", "255.255.255",
        "255.255.255.0x", "255.255.255.1", "255.255.255.0.0", " 255.0.0.0", "255.255.2550.0", "", "255.255.255.0\n",
    ):
        yield case("netmask", value)
    for value in ("A", "AAAA", "a", "MX", "DS", "NSEC", "", "A ", "0"):
        yield case("dns-type", value)


def generated(random):
    def ip4():
        return ".".join(random.choice(["0", "1", "9", "10", "99", "192", "255", "256", "300", "00", "07", ""]) if random.random() < 0.3
                        else str(random.randint(0, 255)) for _ in range(random.choice([4, 4, 4, 4, 3, 5])))

    def ip6():
        groups = [random.choice(["0", "1", "ab", "FFFF", "0db8", "12345", "g", "", "2001"][: random.choice([5, 5, 9])])
                  for _ in range(random.randint(1, 9))]
        if random.random() < 0.7:
            groups[random.randrange(len(groups))] = ""
        text = ":".join(groups)
        if random.random() < 0.3:
            text = random.choice([":" + text, text + ":", "::" + text, text + "::"])
        if random.random() < 0.25:
            text += random.choice([":", "::", ""]) + ip4()
        return text

    def net():
        text = random.choice([ip4, ip6])()
        return text + "/" + random.choice([*NETS, *map(str, range(0, 130, 3))]) if random.random() < 0.7 else text

    for _ in range(2400):
        kind = random.choice(["ip4", "ip6", "ip6", "ip", "ip4-cidr", "ip6-cidr", "ip-cidr", "key-ips", "in-key-list", "netmask"])
        if kind == "in-key-list":
            # The list was checked before: only valid entries
            base = random.choice(["192.0.2.", "10.0.0.", "2001:db8::", "2001:db8:1::"])
            high = 128 if ":" in base else 32
            nets = [f"{base}{random.randint(0, 99)}/{random.randint(0, high)}" for _ in range(random.randint(1, 3))]
            values = [f"{random.choice(['192.0.2.', '10.0.1.', '2001:db8::', '2001:db8:2::'])}{random.randint(0, 99)}", ",".join(nets)]
        elif kind == "netmask":
            values = [".".join(random.choice(["0", "128", "192", "224", "255", "25", "2555", "254"]) for _ in range(4))]
        else:
            values = [{"ip4": ip4, "ip6": ip6}.get(kind, net)()]
        yield {"name": "generated", "args": [kind, *values]}
