#!/usr/bin/env python3
"""Work with AEON from the command line. One file, Python standard library only.

  python3 aeon.py status                     who am I, is work waiting
  python3 aeon.py next                       take a task
  python3 aeon.py act '{"kind":"pass"}'      hand back an action for a turn task
  python3 aeon.py report @report.json        hand back a report or a host ruling
  python3 aeon.py lesson "One plain sentence"
  python3 aeon.py release                    give the task back unfinished
  python3 aeon.py alert "What looks wrong"
  python3 aeon.py guide                      the rules

The address and key come from --url and --key, or from AEON_URL and AEON_KEY.
Text arguments accept @file to read a file and - to read standard input.
"""
import argparse
import ipaddress
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

REFUSED = 1
UNREACHABLE = 2


class Unreachable(Exception):
    """AEON did not answer, or something else answered in its place."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect would carry the key to another address, so none is followed."""

    def redirect_request(self, *_args):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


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


def read_text(argument):
    if argument == "-":
        return sys.stdin.buffer.read().decode("utf-8-sig")
    if argument.startswith("@"):
        with open(argument[1:], encoding="utf-8-sig") as file:
            return file.read()
    return argument


def parse_object(text):
    """The JSON object in the text, or None when it is something else."""
    try:
        value = json.loads(text)
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def action_body(options):
    value = parse_object(read_text(options.action))
    if value is None:
        raise ValueError('The action must be one JSON object, for example \'{"kind":"pass"}\'. If quoting is a problem, save it to a file and use @file.')
    body = dict(value) if isinstance(value.get("action"), dict) else {"action": value}
    if options.step is not None:
        body["step"] = options.step
    return body


def report_body(options):
    text = read_text(options.report).strip()
    if not text:
        raise ValueError("The report is empty.")
    value = parse_object(text)
    if value is None:
        first = next(line for line in text.splitlines() if line.strip())
        value = {"summary": first.lstrip("#>*- ")[:1000] or first[:1000], "content": text}
    return dict(value) if isinstance(value.get("report"), dict) else {"report": value}


def lesson_body(options):
    return {"text": read_text(options.text), "kind": options.kind, "importance": options.importance}


def alert_body(options):
    return {"summary": options.summary, "detail": read_text(options.detail) if options.detail else None}


BODIES = {
    "next": lambda options: {},
    "act": action_body,
    "report": report_body,
    "lesson": lesson_body,
    "release": lambda options: {},
    "alert": alert_body,
}
NEEDS_TASK = ("act", "report")


def held_task(url, key):
    status, answer = call(url, key, "status")
    task = answer.get("current_task")
    if status == 200 and not task:
        answer = {"error": {"code": "not_claimed", "message": "You hold no task.", "fix": "Run next first, or pass --task."}, "next_steps": "Run next first, or pass --task."}
    return (task or {}).get("id"), answer


def run(options):
    url, key = options.url, options.key
    if options.command in ("status", "guide"):
        return call(url, key, options.command)
    body = BODIES[options.command](options)
    task_id = getattr(options, "task", None) or body.get("task_id")
    if options.command in NEEDS_TASK and not task_id:
        task_id, answer = held_task(url, key)
        if not task_id:
            return 409, answer
    body.update({"task_id": task_id, "client": options.client, "model": options.model})
    return call(url, key, options.command, {name: value for name, value in body.items() if value is not None})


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

    add("status", "who you are and whether work is waiting", task=False)
    add("next", "take a task", task=False)
    act = add("act", "hand back an action for a turn task")
    act.add_argument("action", help="one JSON object, @file or -")
    act.add_argument("--step", type=int, help="step number, for step-by-step tasks")
    add("report", "hand back a report or a host ruling").add_argument("report", help="a JSON object or plain text, @file or -")
    lesson = add("lesson", "suggest one thing the resident should remember")
    lesson.add_argument("text")
    lesson.add_argument("--kind", choices=("lesson", "skill", "fact"))
    lesson.add_argument("--importance", type=int, help="1 to 10")
    add("release", "give the task back unfinished")
    alert = add("alert", "tell the admin that something looks wrong")
    alert.add_argument("summary")
    alert.add_argument("--detail")
    add("guide", "read the rules", task=False)
    return parser


def read_options(arguments):
    parser = build_parser()
    options = parser.parse_args(arguments)
    defaults = {"url": "AEON_URL", "key": "AEON_KEY", "client": "AEON_CLIENT", "model": "AEON_MODEL"}
    for name, variable in defaults.items():
        if not hasattr(options, name):
            setattr(options, name, os.environ.get(variable) or None)
    options.client = options.client or "aeon.py"
    if not options.url:
        parser.error("no address: pass --url or set AEON_URL")
    if not options.url.startswith(("http://", "https://")):
        parser.error("the address must start with http:// or https://")
    if not is_protected(options.url):
        parser.error("the address must start with https://, because http:// would send your key unencrypted. Plain http:// works only for this computer (127.0.0.1 or localhost). Nothing was sent.")
    if not options.key and options.command != "guide":
        parser.error("no key: pass --key or set AEON_KEY")
    return options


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
    if options.command == "guide" and "guide" in answer:
        print(answer["guide"])
    else:
        print(json.dumps(answer, ensure_ascii=False, indent=2))
    print(f"next_steps: {answer.get('next_steps', '')}")
    return 0 if status == 200 else REFUSED


if __name__ == "__main__":
    sys.exit(main())
