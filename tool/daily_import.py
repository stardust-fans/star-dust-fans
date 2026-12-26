#!/usr/bin/env python3
"""每天 00:00 为所有角色分站执行 B 站「<歌姬>原创」自动导入。

由 Windows 计划任务 StarDust-BiliDailyImport 调用。默认每个站最多导入
150 条新歌；使用 tool/.bili_cli_config.json 的本地管理员凭据，通过
BILI_CLI_SITE_URL 切换到对应站点。五维基地是聚合站，不在自动导入范围。

日志：tool/logs/bili-import-YYYY-MM-DD.log
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLI = ROOT / "tool" / "bili_cli.py"
LOG_DIR = ROOT / "tool" / "logs"

DEFAULT_LIMIT = 150
BATCH_SIZE = 30
DEFAULT_DELAY = 0.6

# 角色分站（不含 medium5 聚合站）
SITES = [
    ("星尘", "https://stardustinfinity.top"),
    ("诗岸", "https://shian.stardustinfinity.top"),
    ("赤羽", "https://chiyu.stardustinfinity.top"),
    ("海伊", "https://haiyi.stardustinfinity.top"),
    ("永夜", "https://yongye.stardustinfinity.top"),
    ("苍穹", "https://cangqiong.stardustinfinity.top"),
    ("牧心", "https://muxin.stardustinfinity.top"),
]


def site_command(singer: str, limit: int, delay: float):
    return [
        sys.executable, "-X", "utf8", str(CLI), "add",
        "--search", f"{singer}原创",
        "--singer", singer,
        "--limit", str(limit),
        "--batch", str(BATCH_SIZE),
        "--delay", str(delay),
        "--yes", "--skip-filter",
    ]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT, help="每个站最多导入的条数（默认 150）")
    parser.add_argument("--delay", type=float, default=DEFAULT_DELAY, help="B 站请求间隔（秒，默认 0.6）")
    parser.add_argument("--dry-run", action="store_true", help="只打印每个站的命令，不实际导入")
    parser.add_argument("--console", action="store_true", help="同时把实时输出打印到当前终端")
    args = parser.parse_args(argv)

    if args.limit < 0:
        parser.error("--limit 不能小于 0")
    if args.delay < 0:
        parser.error("--delay 不能小于 0")

    if args.dry_run:
        for singer, url in SITES:
            print(f"[{singer}] {url}")
            print(" ", " ".join(site_command(singer, args.limit, args.delay)))
        return 0

    LOG_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now()
    log_path = LOG_DIR / f"bili-import-{stamp:%Y-%m-%d}.log"
    failures = []

    with log_path.open("a", encoding="utf-8") as log:
        def write(text=""):
            log.write(text + "\n")
            log.flush()
            if args.console:
                print(text, flush=True)

        write(f"\n=== {stamp:%Y-%m-%d %H:%M:%S} 每日自动导入开始（每站最多 {args.limit} 条） ===")
        for singer, url in SITES:
            env = os.environ.copy()
            env["BILI_CLI_SITE_URL"] = url
            env["PYTHONUTF8"] = "1"
            env["PYTHONIOENCODING"] = "utf-8"
            cmd = site_command(singer, args.limit, args.delay)
            started = datetime.now()
            write(f"\n===== {singer} | {url} =====")

            proc = subprocess.Popen(
                cmd,
                cwd=ROOT,
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            assert proc.stdout is not None
            for line in proc.stdout:
                write(line.rstrip("\r\n").rstrip())
            code = proc.wait()
            elapsed = (datetime.now() - started).total_seconds()
            if code == 0:
                write(f"--- {singer} 完成（{elapsed:.0f}s）---")
            else:
                failures.append(singer)
                write(f"--- {singer} 失败（exit {code}，{elapsed:.0f}s）---")

        write(f"\n=== 每日自动导入结束：{datetime.now():%Y-%m-%d %H:%M:%S}，失败站点：{'、'.join(failures) or '无'} ===")

    print(f"日志：{log_path}")
    print(f"失败站点：{'、'.join(failures) or '无'}")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
