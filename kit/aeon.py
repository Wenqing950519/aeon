#!/usr/bin/env python3
"""Work with AEON from the command line. One file, Python standard library only.

  python3 aeon.py connect CODE --url ADDRESS trade a one-time code for a key, once
  python3 aeon.py status                     who am I, is work waiting
  python3 aeon.py next                       take a task
  python3 aeon.py act '{"kind":"pass"}'      hand back an action for a turn task
  python3 aeon.py report "@report.json"      hand back a report or a host ruling
                                             --next with either one takes the following task too
  python3 aeon.py lesson "One plain sentence"
  python3 aeon.py next --reflection          read a settled result requested with act --reflect
  python3 aeon.py lesson --task ID --reflection "One observation"   or --skip instead of text
  python3 aeon.py release                    give the task back unfinished
  python3 aeon.py alert "What looks wrong"
  python3 aeon.py guide                      the rules
  python3 aeon.py life_next '{"request_id":"visit-1","max_steps":3}'
  python3 aeon.py life_prepare -             reserve a decision from stdin
  python3 aeon.py life_commit -              confirm the prepared result
  python3 aeon.py life_yield -               release the resident

connect keeps the address and the key in .aeon/key.json next to this file, and every other
command reads them from there. The file can hold several connections, one for tasks and one for
daily life for example: every command finds the one that fits. --url and --key, or AEON_URL and
AEON_KEY, come first.
Text arguments accept "@file" to read a file (PowerShell needs the quotes) and - to read standard input.
"""
import argparse
import codecs
import hashlib
import ipaddress
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

REFUSED = 1
UNREACHABLE = 2
MAX_REPORT = 100_000
HOME = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".aeon")
KEY_FILE = os.path.join(HOME, "key.json")
NOT_CONNECTED = ("this folder is not connected to that address. The key is only in the folder where you ran connect: go on there. Otherwise ask the person for a "
                 "one-time code (in AEON, under 連線, they open this connection and press 重新拿代碼), and run connect with it.")


class Unreachable(Exception):
    """AEON did not answer, or something else answered in its place."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect would carry the key to another address, so none is followed."""

    def redirect_request(self, *_args):
        return None


class NoProxyHere(urllib.request.ProxyHandler):
    """A proxy is another computer: what is meant for this one, a key least of all, does not pass through it."""

    def proxy_open(self, request, proxy, kind):
        is_here = request.type == "http" and is_protected(request.full_url)
        return None if is_here else super().proxy_open(request, proxy, kind)


OPENER = urllib.request.build_opener(NoRedirect, NoProxyHere)


def is_protected(url):
    """Whether a key may be sent there: over https, or without leaving this computer."""
    try:
        parts = urllib.parse.urlsplit(url)
        host = parts.hostname or ""
    except ValueError:
        return False
    if parts.scheme == "https" or host == "localhost":
        return bool(host)
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def explain(url, reason):
    return (
        f"Cannot reach AEON at {url}: {reason}. If this runs in a cloud or sandboxed environment, "
        "its network policy may be blocking that domain. Ask the person to allow it, or to check that AEON is running."
    )


def call(url, key, operation, body=None):
    """Return (http_status, answer). A refusal is an answer too."""
    request = urllib.request.Request(
        f"{url.rstrip('/')}/agent/v1/{operation}",
        data=None if body is None else json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "aeon-kit/1.0"},
        method="GET" if body is None else "POST",
    )
    if key:
        request.add_header("Authorization", f"Bearer {key}")
    try:
        with OPENER.open(request, timeout=60) as response:
            status, raw = response.status, response.read()
    except urllib.error.HTTPError as error:
        status, raw = error.code, error.read()
    except (urllib.error.URLError, OSError) as error:
        raise Unreachable(explain(url, getattr(error, "reason", error))) from error
    try:
        answer = json.loads(raw)
    except ValueError as error:
        raise Unreachable(explain(url, f"HTTP {status} without a JSON answer")) from error
    if not isinstance(answer, dict):
        raise Unreachable(explain(url, f"HTTP {status} with an unexpected answer"))
    return status, answer


def read_saved():
    """The connections kept next to this file, the one used last first.

    Each has id, label, life (whether it is for daily life), url, key, code (its fingerprint), client, model and
    took (the last tasks and visits it was given).
    """
    try:
        with open(KEY_FILE, encoding="utf-8") as file:
            kept = json.load(file)["connections"]
    except (OSError, ValueError, KeyError, TypeError):
        return []
    return [item for item in kept if isinstance(item, dict) and item.get("key")] if isinstance(kept, list) else []


def save(connections):
    """Only this user may read the file, and .gitignore keeps the whole folder out of a repository."""
    os.makedirs(HOME, mode=0o700, exist_ok=True)
    with open(os.path.join(HOME, ".gitignore"), "w", encoding="utf-8") as file:
        file.write("*\n")
    waiting = f"{KEY_FILE}.new"
    with os.fdopen(os.open(waiting, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as file:
        json.dump({"connections": connections}, file)
    os.replace(waiting, KEY_FILE)


def connect(options):
    """Trade the code for the key. The key goes into the file and is never printed."""
    code = "".join(options.code.lower().split()).replace("-", "")
    mark = hashlib.sha256(code.encode("utf-8")).hexdigest()[:16]
    saved = read_saved()
    known = next((item for item in saved if (item.get("url"), item.get("code")) == (options.url, mark)), None)
    if known:  # the same text once more: already connected
        save([known, *(item for item in saved if item is not known)])
        return call(options.url, known["key"], "status")
    save(saved)  # a folder that cannot be written has to show before the code is spent
    names = {"client": options.client or "aeon.py", "model": options.model}
    status, answer = call(options.url, None, "connect", {"code": code, **{name: value for name, value in names.items() if value}})
    if status != 200:
        return status, answer
    # A connection that got a new code takes the place of what was kept for it.
    before = next((item for item in saved if (item.get("url"), item.get("id")) == (options.url, answer.get("id"))), {})
    made = {
        **before, "id": answer.get("id"), "label": answer.get("label"), "life": str(answer["scope"]["type"]).startswith("life"),
        "url": options.url, "key": answer.pop("key"), "code": mark, **names,
    }
    if answer.get("exploration"):
        made["exploration_id"] = answer["exploration"]["id"]
    save([made, *(item for item in saved if item is not before)])
    first = "life_next" if made["life"] else "next"
    now = f"Now unset AEON_KEY, because it comes before this one. Then run {first}." if options.key else f"Now run {first}."
    answer["next_steps"] = f"Connected. The key is in the folder .aeon next to aeon.py: never open, print or upload it. {now}"
    if made.get("exploration_id"):
        answer["next_steps"] += " Use the deadlines and phase in exploration. Stop taking new work when it wraps."
    return status, answer


def decode(raw):
    """Text from a file or a pipe. Windows PowerShell 5 writes UTF-16 unless it is told not to."""
    try:
        return raw.decode("utf-16" if raw.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)) else "utf-8-sig").replace("\r\n", "\n")
    except UnicodeDecodeError as error:
        raise ValueError("That text is not UTF-8, so nothing was sent. Save it to a UTF-8 file, in PowerShell with Set-Content -Encoding utf8, and use \"@file\".") from error


def read_text(argument):
    if argument == "-":
        return decode(sys.stdin.buffer.read())
    if argument.startswith("@"):
        with open(argument[1:], "rb") as file:
            return decode(file.read())
    # The name of a file handed back as the report itself could never be taken back.
    if len(argument) < 260 and os.path.isfile(argument):
        raise ValueError(f'"{argument}" is a file, and nothing was sent. To send what is in it, write "@{argument}".')
    return argument


def parse_object(text, *, object_pairs_hook=None):
    """The JSON object in the text, or None when it is something else."""
    try:
        value = json.loads(text, object_pairs_hook=object_pairs_hook)
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def action_body(options):
    value = parse_object(read_text(options.action))
    if value is None:
        raise ValueError('The action must be one JSON object, for example \'{"kind":"pass"}\'. If quoting is a problem, save it to a file and use "@file".')
    body = dict(value) if isinstance(value.get("action"), dict) else {"action": value}
    if options.step is not None:
        body["step"] = options.step
    if options.reflect:
        body["reflect"] = True
    return body


def report_body(options):
    text = read_text(options.report)
    written = text.strip()
    if not written:
        raise ValueError("The report is empty.")
    repeated = False

    def remember_fields(pairs):
        nonlocal repeated
        fields = dict(pairs)
        repeated = repeated or len(fields) != len(pairs)
        return fields

    value = parse_object(written, object_pairs_hook=remember_fields)
    if value is None:
        first = next(line for line in written.splitlines() if line.strip())
        value = {"summary": first.lstrip("#>*- ")[:1000] or first[:1000], "content": text}
        repeated = False
    body = dict(value) if isinstance(value.get("report"), dict) else {"report": value}
    report = body["report"]
    if "summary" in report:
        if repeated:
            raise ValueError("The report has a repeated field, so nothing was sent. Give each field only once and try again.")
        content = report.get("content")
        if isinstance(content, str) and len(content) > MAX_REPORT:
            raise ValueError(f"The report is longer than {MAX_REPORT:,} characters, so nothing was sent. Shorten it and try again.")
    return body


def lesson_body(options):
    if options.reflection and not options.task:
        raise ValueError("Pass --task with the id from reflection.packet.task.id.")
    if options.skip:
        if not options.reflection or options.text is not None or options.kind or options.importance is not None:
            raise ValueError("Use --skip only with --reflection and without lesson details.")
        return {"reflection": True, "skip": True}
    if options.text is None:
        raise ValueError("Give one lesson or use --reflection --task ID --skip.")
    return {"text": read_text(options.text), "kind": options.kind, "importance": options.importance, "reflection": options.reflection or None}


def alert_body(options):
    return {"summary": options.summary, "detail": read_text(options.detail) if options.detail else None}


BODIES = {
    "next": lambda options: {"reflection": True} if options.reflection else {},
    "act": action_body,
    "report": report_body,
    "lesson": lesson_body,
    "release": lambda options: {},
    "alert": alert_body,
}
NEEDS_TASK = ("act", "report")
LIFE = ("life_next", "life_prepare", "life_commit", "life_yield")
TAKING = ("next", "life_next")
TOOK = 20  # how many tasks and visits a connection remembers
WIDTH = 160  # how much of an answer stays on one line
NO_TASK = {"error": {"code": "not_claimed", "message": "You hold no task.", "fix": "Run next first, or pass --task."}, "next_steps": "Run next first, or pass --task."}


def connections_for(options):
    """The connections this command may use, the one used last first. A key that was given comes alone."""
    if options.key:
        return [{"key": options.key}]
    here = [item for item in read_saved() if item.get("url") == options.url]
    if options.command == "status":
        return here
    return [item for item in here if bool(item.get("life")) == (options.command in LIFE)] or here


def send(options, connection, operation, body):
    names = {"client": options.client or connection.get("client") or "aeon.py", "model": options.model or connection.get("model")}
    return call(options.url, connection["key"], operation, {name: value for name, value in {**body, **names}.items() if value is not None})


def remember(connection, place, *, reviewing=False):
    """An older review needs its own connection without redirecting retries of the last task."""
    saved = read_saved()
    if reviewing:
        for item in saved:
            if item["key"] == connection["key"]:
                item["review_of"] = place
    else:
        saved = [item for item in saved if item["key"] != connection["key"]]
        saved.insert(0, {**connection, "took": [*connection.get("took", []), place][-TOOK:]})
    try:
        save(saved)
    except OSError:
        pass  # the task is taken, and that matters more than this note


def take(options, connections, operation, body):
    """Ask one connection after the other, until one has something to do."""
    replies = []
    for connection in connections:
        status, answer = send(options, connection, operation, body)
        packet = (answer.get("reflection") or {}).get("packet", answer)
        place = answer.get("run_id") or (packet.get("task") or {}).get("id")
        if status == 200 and place:
            if not options.key:
                remember(connection, place, reviewing=bool(body.get("reflection")))
            return status, answer
        if operation == "life_next" and (connection.get("exploration_id") or answer.get("exploration")):
            return status, answer  # a later connection is a different authorization
        replies.append((status, answer))
    return next((reply for reply in replies if reply[0] == 200), replies[0])


def go_on(options, connections, connection, answer):
    """The following task came with the receipt. When this connection has none left, another one in this folder may."""
    task = answer["next"].get("task")
    if task and not options.key:
        remember(connection, task["id"])
    others = [] if task else [item for item in connections if item is not connection]
    following = take(options, others, "next", {})[1] if others else {}
    if not following.get("task"):
        return answer
    advice = following.pop("next_steps")
    return {**answer, "next": following, "next_steps": f'Recorded. The following task is in "next". {advice}'}


def holder(connections, place):
    """The connection that took this task or visit. Another key would look like somebody reaching for work that is not theirs."""
    return next((item for item in connections if place and (place == item.get("review_of") or place in item.get("took", []))), connections[0])


def show_status(options, connections):
    """The connection used last that still works, and what else this folder has."""
    refused = None
    for connection in connections:
        status, answer = call(options.url, connection["key"], "status")
        if status == 200:
            others = [{"label": item.get("label"), "for": "daily life" if item.get("life") else "tasks"} for item in connections if item is not connection]
            if others:
                advice = answer.pop("next_steps")
                answer["also_connected"] = others
                answer["next_steps"] = f"{advice} This folder has more than one connection: next is for tasks, life_next for daily life, and each finds the one that fits."
            return status, answer
        if connection.get("exploration_id"):
            return status, answer
        refused = refused or (status, answer)
    return refused


def held_task(options, connections):
    """(connection, task id, None) for the task in hand, or (None, None, why there is none)."""
    problem = None
    for connection in connections:
        status, answer = call(options.url, connection["key"], "status")
        task = answer.get("current_task")
        if task:
            return connection, task["id"], None
        problem = problem or (status != 200 and answer)
    # Nothing is in hand. AEON knows what became of the task that was taken last, and an answer that is sent twice counts once.
    last = next(((item, place) for item in connections for place in reversed(item.get("took", [])) if place.startswith("tsk_")), None)
    return (*last, None) if last and not problem else (None, None, problem or NO_TASK)


def life_body(options):
    value = parse_object(read_text(options.body))
    if value is None:
        raise ValueError("Supply one daily life JSON object, @file or -.")
    return value


def run(options):
    if options.command == "connect":
        return connect(options)
    if options.command == "guide":
        return call(options.url, options.key, "guide")
    connections = connections_for(options)
    if options.command == "status":
        return show_status(options, connections)
    body = life_body(options) if options.command in LIFE else BODIES[options.command](options)
    if options.command in TAKING:
        return take(options, connections, options.command, body)
    place = getattr(options, "task", None) or body.get("task_id") or body.get("run_id")
    connection = holder(connections, place)
    if options.command in NEEDS_TASK and not place:
        connection, place, problem = held_task(options, connections)
        if problem:
            return 409, problem
    if options.command not in LIFE:
        body["task_id"] = place
    if getattr(options, "next", False):
        body["next"] = True
    status, answer = send(options, connection, options.command, body)
    if body.get("next") and "next" in answer:
        answer = go_on(options, connections, connection, answer)
    return status, answer


def build_parser():
    shared = argparse.ArgumentParser(add_help=False, argument_default=argparse.SUPPRESS)
    shared.add_argument("--url", help="address of AEON (or AEON_URL)")
    shared.add_argument("--key", help="your key (or AEON_KEY)")
    shared.add_argument("--client", help="the tool you are (or AEON_CLIENT)")
    shared.add_argument("--model", help="the model you are (or AEON_MODEL)")

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter, parents=[shared])
    commands = parser.add_subparsers(dest="command", required=True)

    def add(name, summary, task=True):
        command = commands.add_parser(name, help=summary, parents=[shared])
        if task:
            command.add_argument("--task", help="task id; default: the task you hold")
        return command

    add("connect", "trade a one-time code for a key, which is kept next to this file", task=False).add_argument("code")
    add("status", "who you are and whether work is waiting", task=False)
    take_task = add("next", "take a task", task=False)
    take_task.add_argument("--reflection", action="store_true", help="read a settled result without taking a new task")
    act = add("act", "hand back an action for a turn task")
    act.add_argument("action", help="one JSON object, @file or -")
    act.add_argument("--step", type=int, help="step number, for step-by-step tasks")
    act.add_argument("--reflect", action="store_true", help="request the result after the round settles")
    report = add("report", "hand back a report or a host ruling")
    report.add_argument("report", help="a JSON object or plain text, @file or -")
    for command in (act, report):
        command.add_argument("--next", action="store_true", help="take the following task in the same go")
    lesson = add("lesson", "suggest one thing the resident should remember")
    lesson.add_argument("text", nargs="?")
    lesson.add_argument("--reflection", action="store_true", help="answer a settled result with --task and its original task id")
    lesson.add_argument("--skip", action="store_true", help="close a reflection without a lesson")
    lesson.add_argument("--kind", choices=("lesson", "skill", "fact"))
    lesson.add_argument("--importance", type=int, help="1 to 10")
    add("release", "give the task back unfinished")
    alert = add("alert", "tell the admin that something looks wrong")
    alert.add_argument("summary")
    alert.add_argument("--detail")
    add("guide", "read the rules", task=False)
    for operation in LIFE:
        add(operation, "daily life step", task=False).add_argument("body", help="one JSON object, @file or -")
    return parser


def read_options(arguments):
    parser = build_parser()
    options = parser.parse_args(arguments)
    saved = read_saved()
    defaults = {"url": "AEON_URL", "key": "AEON_KEY", "client": "AEON_CLIENT", "model": "AEON_MODEL"}
    for name, variable in defaults.items():
        if not hasattr(options, name):
            setattr(options, name, os.environ.get(variable) or None)
    options.url = (options.url or next((item.get("url") for item in saved), None) or "").rstrip("/")
    keyless = options.command in ("guide", "connect")
    if not options.url:
        parser.error("no address: pass --url or set AEON_URL" if options.key or keyless else NOT_CONNECTED)
    if not options.url.startswith(("http://", "https://")):
        parser.error("the address must start with http:// or https://")
    if not is_protected(options.url):
        parser.error("the address must start with https://, because http:// would send your key unencrypted. Plain http:// works only for this computer (127.0.0.1 or localhost). Nothing was sent.")
    if not keyless and not connections_for(options):  # a saved key goes only to the address it came from
        parser.error(NOT_CONNECTED)
    return options


def layout(value, margin="\n"):
    """One JSON text for people and programs alike: whatever fits on a line stays on one line."""
    flat = json.dumps(value, ensure_ascii=False)
    if len(flat) <= WIDTH or not isinstance(value, (dict, list)):
        return flat
    inner = f"{margin}  "
    if isinstance(value, dict):
        return "{" + inner + f",{inner}".join(f"{json.dumps(name, ensure_ascii=False)}: {layout(item, inner)}" for name, item in value.items()) + margin + "}"
    return "[" + inner + f",{inner}".join(layout(item, inner) for item in value) + margin + "]"


def main(arguments=None):
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    options = read_options(arguments)
    try:
        status, answer = run(options)
    except Unreachable as error:
        print(error, file=sys.stderr)
        return UNREACHABLE
    except (ValueError, OSError) as error:
        print(error, file=sys.stderr)
        return REFUSED
    print(answer["guide"] if options.command == "guide" and "guide" in answer else layout(answer))
    return 0 if status == 200 else REFUSED


if __name__ == "__main__":
    sys.exit(main())
