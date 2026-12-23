"""func/backup-schedule.php: schedules, time zones and changes of the clocks."""

COMMAND = ["{php}", "{src}/func/backup-schedule.php"]
TOOL = ["backup-schedule"]

VALID = [
    "hourly:0", "hourly:05", "hourly:59", "hourly:60", "hourly:", "hourly:5\n", "daily:03:15",
    "daily:3:5", "daily:24:00", "daily:03:60", "daily:0315", "weekly:1:03:15", "weekly:7:03:15",
    "weekly:0:03:15", "weekly:8:03:15", "monthly:1:03:15", "monthly:28:03:15", "monthly:29:03:15",
    "monthly:0:03:15", "cron:* * * * *", "cron:*/15 * * * *", "cron:*/0 * * * *", "cron:5/20 * * * *",
    "cron:5/1 * * * *", "cron:1-5 * * * *", "cron:5-1 * * * *", "cron:1-30/7 * * * *", "cron:1,2,3 * * * *",
    "cron:1,,3 * * * *", "cron:60 * * * *", "cron:0 24 * * *", "cron:0 0 0 * *", "cron:0 0 32 * *",
    "cron:0 0 * 13 *", "cron:0 0 * * 8", "cron:0 0 * * 7", "cron:0 0 * * SUN", "cron:0 0 31 2 *",
    "cron:0 0 30 2 1", "cron:0 0 29 2 *", "cron:0 0  * *", "cron:0 0 * * * *", "cron: 0 0 * * *", "cron:0 0 * *",
    "cron:0 0 * * *\n", "cron:-1 0 * * *", "cron:100 0 * * *", "", "never", "HOURLY:5", " hourly:5",
]
# Around the changes of the clocks: an hour that is there twice, one that is missing, one at
# midnight, and one of 30 minutes. All in the past: the data of a zone may still change for a
# later year, and PHP carries data of its own
ZONES = {
    "Europe/Berlin": [1761440400, 1743296400],
    "America/Havana": [1762059600, 1741496400],
    "Australia/Lord_Howe": [1743865200, 1759591800],
    "Asia/Ho_Chi_Minh": [1761440400],
    "UTC": [1761440400],
}
SCHEDULES = [
    "hourly:15", "hourly:30", "daily:00:00", "daily:01:45", "daily:02:30", "daily:05:00", "weekly:7:02:30",
    "monthly:1:00:00", "cron:*/20 1-3 * * *", "cron:0 0 1 * 1", "cron:0 0 29 2 *",
]


def cases():
    for schedule in VALID:
        yield {"name": f"valid {schedule!r}", "args": ["valid", schedule]}
    for zone, changes in ZONES.items():
        for change in changes:
            for schedule in SCHEDULES:
                yield {
                    "name": f"next {schedule} in {zone} around {change}",
                    "args": ["next", schedule, str(change - 90000), "30" if "hourly" in schedule else "5"],
                    "env": {"ARC_TZ": zone},
                }
    for zone in ("", "0", "Nowhere/City", "europe/berlin"):
        yield {"name": f"zone {zone!r}", "args": ["next", "daily:02:30", "1761440400"], "env": {"ARC_TZ": zone}}
    yield {"name": "no zone", "args": ["next", "daily:02:30", "1761440400"]}
    for args in (
        [], ["next"], ["valid"], ["next", "daily:02:30"], ["next", "daily:02:30", "x"], ["next", "daily:02:30", "-5"],
        ["next", "daily:02:30", "0"], ["next", "daily:02:30", "1761440400\n"], ["next", "daily:02:30", "1234567890123"],
        ["next", "daily:02:30", "1761440400", "0"], ["next", "daily:02:30", "1761440400", "101"],
        ["next", "daily:02:30", "1761440400", "2x"], ["next", "daily:02:30", "1761440400", "x"],
        ["next", "cron:0 0 31 2 *", "1761440400"], ["next", "never", "1761440400"], ["interval", "never"],
        ["interval", "cron:0 0 31 2 *"], ["other", "daily:02:30"], ["other", "never"],
    ):
        yield {"name": f"arguments {args}", "args": args}
    for schedule in ("hourly:15", "daily:02:30", "weekly:7:02:30", "monthly:1:00:00", "cron:0 3,5 * * *", "cron:0 0 29 2 *"):
        for zone in ("UTC", "Europe/Berlin"):
            yield {"name": f"interval {schedule} in {zone}", "args": ["interval", schedule], "env": {"ARC_TZ": zone}}


def generated(random):
    zones = list(ZONES) + [
        "America/New_York", "America/Santiago", "Africa/Casablanca", "Asia/Beirut", "Pacific/Chatham", "Europe/Dublin",
        # A change of the clocks that is no summer time
        "Africa/Windhoek", "America/Metlakatla", "Antarctica/Casey", "Asia/Famagusta", "Asia/Pyongyang",
        "Pacific/Norfolk",
    ]

    def field(low, high):
        kind = random.randrange(6)
        a, b = sorted(random.randint(low, high) for _ in range(2))
        return ["*", str(a), f"{a}-{b}", f"*/{random.randint(0, 30)}", f"{a}/{random.randint(1, 9)}", f"{a},{b}"][kind]

    for _ in range(2000):
        schedule = random.choice([
            f"hourly:{random.randint(0, 61)}",
            f"daily:{random.randint(0, 24)}:{random.randint(0, 60)}",
            f"weekly:{random.randint(0, 8)}:{random.randint(0, 23)}:{random.randint(0, 59)}",
            f"monthly:{random.randint(1, 29)}:{random.randint(0, 4)}:{random.randint(0, 59)}",
            f"cron:{field(0, 59)} {field(0, 23)} {field(1, 31)} {field(1, 12)} {field(0, 7)}",
        ])
        zone = random.choice(zones)
        start = random.randint(1420070400, 1609459200)
        yield {"name": "generated", "args": ["next", schedule, str(start), "40"], "env": {"ARC_TZ": zone}}
