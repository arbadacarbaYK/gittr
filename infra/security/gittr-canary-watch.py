#!/usr/bin/env python3
"""
gittr-canary-watch — lightweight, zero-dependency nginx access-log canary & exploit alerter.

Tails /var/log/nginx/access.log (read-only, logrotate-safe) and sends rate-limited
Telegram alerts to the private operator chat on:
  - Tier 1 (instant): backdoor/ARTEX canary paths (/__sh_*, /zzprobe, /rx8899, ...),
    shell/RCE injection attempts against /api/*, and high-signal gittr secret probes.
  - Tier 2 (burst): targeted recon sweeps (>= 3 distinct sensitive probe paths such as
    /.env, /.git/config, /.ssh/* from the same IP within 10 minutes), filtering out
    single-shot drive-by internet scanners.

Zero impact on nginx or Next.js latency; no listening ports; no external dependencies.
"""

from __future__ import annotations

import argparse
import collections
import html
import json
import os
import re
import signal
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Deque, Dict, List, Optional, Set, Tuple

# Standard nginx combined access log format:
# <ip> - <user> [<time>] "<method> <target> <proto>" <status> <bytes> "<ref>" "<ua>"
NGINX_LOG_RE = re.compile(
    r'^(?P<ip>\S+)\s+\S+\s+\S+\s+\[(?P<ts>[^\]]+)\]\s+'
    r'"(?P<method>[A-Z]+)\s+(?P<target>\S+)(?:\s+[^"]*)?"\s+'
    r'(?P<status>\d{3})\s+(?P<bytes>\S+)\s+'
    r'"(?P<ref>[^"]*)"\s+"(?P<ua>[^"]*)"'
)

# Tier 1a: Explicit canary / backdoor / ARTEX artifact paths (zero legitimate hits)
BACKDOOR_CANARY_RE = re.compile(
    r'(?:^|/)(?:__sh_[a-zA-Z0-9_-]*|__pwn[a-zA-Z0-9_-]*|__cmd|__exec|__eval|'
    r'zzprobe[a-zA-Z0-9_.-]*|rx8899[a-zA-Z0-9_.-]*|gittr-sh(?:\.js)?)(?:/|\?|$)',
    re.IGNORECASE,
)

# Tier 1b: Shell injection / server-secret exfil payloads targeting /api/*
API_RCE_PAYLOAD_RE = re.compile(
    r'(?:'
    r'\$\(|%24%28|\$\{IFS\}|%24%7BIFS%7D|`[^`]*`|%60|'
    r'/root/\.secrets|/opt/ngit/|platform-operator\.nsec|cloudflare\.ini|'
    r'/etc/passwd|/etc/shadow|/root/\.ssh/authorized_keys|'
    r'webhook\.site|interact\.sh|oast\.(?:pro|live|site|online|fun|me)|burpcollaborator\.net'
    r')',
    re.IGNORECASE,
)

# Exclude legacy Dec 31 phishing DM link clicks hitting /api/github/callback?error=...
# (now safely answered with static zero-JS HTTP 400 Security Notice).
LEGACY_OAUTH_ERROR_RE = re.compile(r'^/api/github/callback\?[^ ]*\berror=', re.IGNORECASE)

# Tier 1c: High-signal gittr-specific secret/internal probes
# (Note: /.env.local is scanned by generic AWS/GCP bots so it lives in Tier 2's dotenv bucket.)
HIGH_SIGNAL_SECRET_RE = re.compile(
    r'(?:'
    r'^/\.ssh/authorized_keys(?:\b|$)|'
    r'^/_next/server(?:/|$)|'
    r'^/opt/ngit(?:/|$)|'
    r'^/root/\.secrets(?:/|$)'
    r')',
    re.IGNORECASE,
)

# Tier 2: Common recon paths — single hits are noisy internet scanners (already 444'd),
# so alert only when one IP hits >= BURST_DISTINCT_THRESHOLD distinct buckets in BURST_WINDOW_SECS.
RECON_BUCKETS: List[Tuple[str, re.Pattern[str]]] = [
    ("dotenv", re.compile(r'^/\.env(?:\.[a-z0-9_-]+)?(?:\?|$)', re.IGNORECASE)),
    ("git_config", re.compile(r'^/\.git(?:/|$)', re.IGNORECASE)),
    ("ssh_dir", re.compile(r'^/\.ssh(?:/|$)', re.IGNORECASE)),
    ("cloud_creds", re.compile(r'^/\.(?:aws|kube|docker|npmrc|pypirc|netrc)(?:/|$)', re.IGNORECASE)),
    ("wp_probe", re.compile(r'^/(?:wp-login\.php|xmlrpc\.php|wp-admin(?:/|$))', re.IGNORECASE)),
    ("db_admin", re.compile(r'^/(?:phpmyadmin|pma|adminer(?:\.php)?)(?:/|$)', re.IGNORECASE)),
    ("debug_admin", re.compile(r'^/(?:actuator|debug/pprof|server-status|internal/admin|_profiler)(?:/|$)', re.IGNORECASE)),
    ("backup_dump", re.compile(r'^/(?:backup|dump|db|database)\.(?:sql|zip|tar|gz|bak)', re.IGNORECASE)),
]


@dataclass(frozen=True)
class LogEvent:
    ip: str
    ts: str
    method: str
    target: str
    status: int
    ua: str


@dataclass(frozen=True)
class Alert:
    rule: str
    severity: str
    ip: str
    summary: str
    target: str
    status: int
    ua: str
    ts: str


def parse_nginx_line(line: str) -> Optional[LogEvent]:
    m = NGINX_LOG_RE.match(line)
    if not m:
        return None
    return LogEvent(
        ip=m.group("ip"),
        ts=m.group("ts"),
        method=m.group("method"),
        target=m.group("target"),
        status=int(m.group("status")),
        ua=m.group("ua"),
    )


def _decode_for_inspection(target: str) -> str:
    try:
        once = urllib.parse.unquote(target)
        return f"{target} {once}"
    except Exception:
        return target


class CanaryDetector:
    """Stateful detector with burst correlation, per-(ip,rule) cooldown, and global rate cap."""

    def __init__(
        self,
        *,
        ignore_ips: Optional[Set[str]] = None,
        burst_threshold: int = 3,
        burst_window_secs: int = 600,
        ip_rule_cooldown_secs: int = 3600,
        global_max_per_hour: int = 10,
    ) -> None:
        self.ignore_ips: Set[str] = set(ignore_ips or {"127.0.0.1", "::1"})
        self.burst_threshold = burst_threshold
        self.burst_window_secs = burst_window_secs
        self.ip_rule_cooldown_secs = ip_rule_cooldown_secs
        self.global_max_per_hour = global_max_per_hour

        # ip -> deque of (timestamp_epoch, bucket_name, target)
        self._recon_history: Dict[str, Deque[Tuple[float, str, str]]] = {}
        # (ip, rule) -> last_alert_epoch
        self._last_alert: Dict[Tuple[str, str], float] = {}
        # rolling 1h timestamps of sent alerts
        self._global_sent: Deque[float] = collections.deque()
        self._suppressed_notified_at: Optional[float] = None

    def _allow_alert(self, ip: str, rule: str, now: float) -> Tuple[bool, bool]:
        """Returns (should_send, send_rate_cap_notice)."""
        last = self._last_alert.get((ip, rule))
        if last is not None and now - last < self.ip_rule_cooldown_secs:
            return False, False

        while self._global_sent and now - self._global_sent[0] > 3600:
            self._global_sent.popleft()

        if len(self._global_sent) >= self.global_max_per_hour:
            if self._suppressed_notified_at is None or now - self._suppressed_notified_at >= 3600:
                self._suppressed_notified_at = now
                return False, True
            return False, False

        self._last_alert[(ip, rule)] = now
        self._global_sent.append(now)
        # Bound state dicts against memory growth from huge scans
        if len(self._last_alert) > 5000:
            cutoff = now - self.ip_rule_cooldown_secs
            self._last_alert = {k: v for k, v in self._last_alert.items() if v > cutoff}
        return True, False

    def inspect(self, ev: LogEvent, now: Optional[float] = None) -> Tuple[Optional[Alert], bool]:
        """Inspect a parsed LogEvent. Returns (alert_or_none, send_rate_cap_notice)."""
        if ev.ip in self.ignore_ips:
            return None, False

        ts_now = time.time() if now is None else now
        path_only = ev.target.split("?", 1)[0]
        decoded = _decode_for_inspection(ev.target)

        candidate: Optional[Alert] = None

        # Tier 1a: Canary / backdoor paths
        if BACKDOOR_CANARY_RE.search(path_only) or BACKDOOR_CANARY_RE.search(decoded):
            candidate = Alert(
                rule="backdoor_canary",
                severity="CRITICAL",
                ip=ev.ip,
                summary="Canary / backdoor path hit",
                target=ev.target,
                status=ev.status,
                ua=ev.ua,
                ts=ev.ts,
            )

        # Tier 1b: Shell injection / exfil payload targeting /api/*
        elif path_only.startswith("/api/") and not LEGACY_OAUTH_ERROR_RE.match(ev.target):
            if API_RCE_PAYLOAD_RE.search(decoded):
                candidate = Alert(
                    rule="api_rce_probe",
                    severity="CRITICAL",
                    ip=ev.ip,
                    summary="Command-injection / secret-exfil probe on /api/",
                    target=ev.target,
                    status=ev.status,
                    ua=ev.ua,
                    ts=ev.ts,
                )
            elif path_only == "/api/notifications/deliver" and ev.status in (401, 403):
                candidate = Alert(
                    rule="notify_deliver_probe",
                    severity="HIGH",
                    ip=ev.ip,
                    summary="Unauthorized probe on /api/notifications/deliver",
                    target=ev.target,
                    status=ev.status,
                    ua=ev.ua,
                    ts=ev.ts,
                )

        # Tier 1c: High-signal gittr-specific secret probes
        elif HIGH_SIGNAL_SECRET_RE.search(path_only):
            candidate = Alert(
                rule="high_signal_secret_probe",
                severity="HIGH",
                ip=ev.ip,
                summary="High-signal secret/internal path probe",
                target=ev.target,
                status=ev.status,
                ua=ev.ua,
                ts=ev.ts,
            )

        # Tier 2: Multi-category recon burst from a single IP
        else:
            matched_bucket: Optional[str] = None
            for name, rx in RECON_BUCKETS:
                if rx.search(path_only):
                    matched_bucket = name
                    break
            if matched_bucket:
                dq = self._recon_history.setdefault(ev.ip, collections.deque())
                dq.append((ts_now, matched_bucket, path_only))
                cutoff = ts_now - self.burst_window_secs
                while dq and dq[0][0] < cutoff:
                    dq.popleft()
                distinct_buckets = sorted({b for _, b, _ in dq})
                if len(distinct_buckets) >= self.burst_threshold:
                    candidate = Alert(
                        rule="recon_burst",
                        severity="MEDIUM",
                        ip=ev.ip,
                        summary=f"Targeted recon sweep ({len(distinct_buckets)} probe types: {', '.join(distinct_buckets)})",
                        target=ev.target,
                        status=ev.status,
                        ua=ev.ua,
                        ts=ev.ts,
                    )
                if len(self._recon_history) > 5000:
                    self._recon_history = {
                        k: v for k, v in self._recon_history.items() if v and v[-1][0] >= cutoff
                    }

        if candidate is None:
            return None, False

        allow, cap_notice = self._allow_alert(ev.ip, candidate.rule, ts_now)
        if allow:
            return candidate, False
        return None, cap_notice


def format_telegram_html(alert: Alert, host_label: str = "gittr.space") -> str:
    icon = {"CRITICAL": "🚨", "HIGH": "⚠️", "MEDIUM": "🔎"}.get(alert.severity, "🔔")
    safe_target = html.escape(alert.target[:220] + ("…" if len(alert.target) > 220 else ""))
    safe_ua = html.escape(alert.ua[:120] + ("…" if len(alert.ua) > 120 else ""))
    safe_summary = html.escape(alert.summary)
    safe_ip = html.escape(alert.ip)
    safe_ts = html.escape(alert.ts)
    safe_host = html.escape(host_label)
    safe_rule = html.escape(alert.rule)

    return (
        f"{icon} <b>[{alert.severity}] {safe_host} canary</b>\n"
        f"<b>Rule:</b> <code>{safe_rule}</code> — {safe_summary}\n"
        f"<b>IP:</b> <code>{safe_ip}</code>  <b>HTTP:</b> <code>{alert.status}</code>\n"
        f"<b>Path:</b> <code>{safe_target}</code>\n"
        f"<b>UA:</b> <code>{safe_ua}</code>\n"
        f"<b>Time:</b> <code>{safe_ts}</code>"
    )


def send_telegram(bot_token: str, chat_id: str, text_html: str, timeout: int = 10) -> bool:
    url = f"https://api.telegram.org/bot{bot_token}/sendMessage"
    payload = json.dumps(
        {
            "chat_id": chat_id,
            "text": text_html,
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return 200 <= resp.status < 300
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        print(f"[gittr-canary-watch] telegram send failed: {exc}", file=sys.stderr, flush=True)
        return False


def tail_file(
    log_path: str,
    detector: CanaryDetector,
    *,
    bot_token: str,
    chat_id: str,
    host_label: str,
    poll_interval: float = 1.0,
) -> None:
    running = True

    def _stop(_signum: int, _frame: object) -> None:
        nonlocal running
        running = False

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)

    fh = None
    inode: Optional[int] = None
    print(f"[gittr-canary-watch] watching {log_path} (host={host_label})", flush=True)

    try:
        while running:
            try:
                st = os.stat(log_path)
            except FileNotFoundError:
                time.sleep(poll_interval)
                continue

            if fh is None or inode != st.st_ino:
                if fh is not None:
                    fh.close()
                fh = open(log_path, "r", encoding="utf-8", errors="replace")
                if inode is None:
                    # First startup: seek to end so we never replay old logs.
                    fh.seek(0, os.SEEK_END)
                inode = st.st_ino
            elif st.st_size < fh.tell():
                # File truncated in place (copytruncate)
                fh.seek(0, os.SEEK_SET)

            line = fh.readline()
            if not line:
                time.sleep(poll_interval)
                continue

            ev = parse_nginx_line(line)
            if ev is None:
                continue

            alert, cap_notice = detector.inspect(ev)
            if alert is not None:
                msg = format_telegram_html(alert, host_label=host_label)
                print(
                    f"[gittr-canary-watch] ALERT rule={alert.rule} ip={alert.ip} status={alert.status} target={alert.target[:160]}",
                    flush=True,
                )
                send_telegram(bot_token, chat_id, msg)
            elif cap_notice:
                notice = (
                    f"🔇 <b>{html.escape(host_label)} canary</b>\n"
                    f"Alert rate cap ({detector.global_max_per_hour}/hr) reached; "
                    f"suppressing further alerts for up to 1 hour. Check nginx logs + fail2ban."
                )
                print("[gittr-canary-watch] global alert rate cap reached", flush=True)
                send_telegram(bot_token, chat_id, notice)
    finally:
        if fh is not None:
            fh.close()


def replay_file(log_path: str, detector: CanaryDetector) -> int:
    import gzip

    opener = gzip.open if log_path.endswith(".gz") else open
    alerts = 0
    total = 0
    base_now = time.time()
    with opener(log_path, "rt", encoding="utf-8", errors="replace") as fh:
        for i, line in enumerate(fh):
            total += 1
            ev = parse_nginx_line(line)
            if ev is None:
                continue
            alert, _ = detector.inspect(ev, now=base_now + (i * 0.001))
            if alert is not None:
                alerts += 1
                print(f"[{alert.severity}] {alert.rule} ip={alert.ip} status={alert.status} target={alert.target[:140]}")
    print(f"Replay complete: {total} lines scanned -> {alerts} alert(s) triggered.")
    return alerts


def main() -> int:
    parser = argparse.ArgumentParser(description="gittr nginx canary & exploit alerter")
    parser.add_argument("--log", default=os.environ.get("CANARY_LOG_PATH", "/var/log/nginx/access.log"))
    parser.add_argument("--host-label", default=os.environ.get("CANARY_HOST_LABEL", "gittr.space"))
    parser.add_argument("--replay", metavar="PATH", help="Dry-run against an access log (.log or .gz) and exit")
    parser.add_argument("--send-test", action="store_true", help="Send a single test ping to Telegram and exit")
    args = parser.parse_args()

    ignore_env = os.environ.get("CANARY_IGNORE_IPS", "127.0.0.1,::1,91.99.86.115,2a01:4f8:c012:53ea::1")
    ignore_ips = {ip.strip() for ip in ignore_env.split(",") if ip.strip()}

    detector = CanaryDetector(
        ignore_ips=ignore_ips,
        burst_threshold=int(os.environ.get("CANARY_BURST_THRESHOLD", "3")),
        burst_window_secs=int(os.environ.get("CANARY_BURST_WINDOW_SECS", "600")),
        ip_rule_cooldown_secs=int(os.environ.get("CANARY_COOLDOWN_SECS", "3600")),
        global_max_per_hour=int(os.environ.get("CANARY_MAX_ALERTS_PER_HOUR", "10")),
    )

    if args.replay:
        replay_file(args.replay, detector)
        return 0

    bot_token = os.environ.get("CANARY_TELEGRAM_BOT_TOKEN") or os.environ.get("TELEGRAM_BOT_TOKEN", "")
    chat_id = os.environ.get("CANARY_TELEGRAM_CHAT_ID", "")
    if not bot_token or not chat_id:
        print(
            "[gittr-canary-watch] ERROR: CANARY_TELEGRAM_BOT_TOKEN and CANARY_TELEGRAM_CHAT_ID must be set.",
            file=sys.stderr,
        )
        return 2

    if args.send_test:
        msg = (
            f"🟢 <b>{html.escape(args.host_label)} canary watch online</b>\n"
            f"Monitoring <code>{html.escape(args.log)}</code> for backdoor/ARTEX paths, "
            f"<code>/api/</code> shell-injection probes, secret-path hits, and multi-path recon sweeps."
        )
        ok = send_telegram(bot_token, chat_id, msg)
        print("Test alert sent." if ok else "Test alert FAILED.")
        return 0 if ok else 1

    tail_file(
        args.log,
        detector,
        bot_token=bot_token,
        chat_id=chat_id,
        host_label=args.host_label,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
