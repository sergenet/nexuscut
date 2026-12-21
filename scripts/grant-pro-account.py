#!/usr/bin/env python3
"""Grant a comped NexusCut Pro entitlement to an email address.

Usage:
    python scripts/grant-pro-account.py someone@example.com

The account is created if it does not exist yet. The person then signs in at
https://nexuscut.io/account with that email (magic link) and has full Pro access.
This script only edits the production SQLite database over SSH; it does not
email the user or charge anything.
"""
import base64
import json
import os
import pathlib
import sys

import paramiko

BASE_DIR = pathlib.Path(__file__).resolve().parent.parent
HOST = "209.74.79.56"
APP_DIR = "/var/www/nexuscut"

NODE_SCRIPT = r"""
const crypto = require('crypto');
const fs = require('fs');
if (fs.existsSync('.env')) {
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (match && !process.env[match[1]]) {
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, '').replace(/\r$/, '');
    }
  }
}
const email = (process.env.COMP_EMAIL || '').trim().toLowerCase();
if (!email) throw new Error('COMP_EMAIL missing');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
(async () => {
  const user = await prisma.user.upsert({
    where: { email },
    update: { isPro: true, planTier: 'pro' },
    create: { email, clerkId: `comp-${crypto.randomUUID()}`, isPro: true, planTier: 'pro' },
  });
  const saved = await prisma.user.findUnique({ where: { email }, select: { id: true, email: true, isPro: true, planTier: true, billingSource: true } });
  console.log(JSON.stringify(saved));
  await prisma.$disconnect();
})().catch(async (error) => {
  console.error(error.message || error);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
"""


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: python scripts/grant-pro-account.py <email>")
        return 2
    email = sys.argv[1].strip().lower()
    password = os.environ.get("VPS_PASSWORD")
    if not password and (BASE_DIR / ".vps-password").exists():
        password = (BASE_DIR / ".vps-password").read_text(encoding="utf-8").strip()
    if not password:
        print("VPS_PASSWORD is not set and .vps-password is missing.")
        return 1

    encoded = base64.b64encode(NODE_SCRIPT.encode("utf-8")).decode("ascii")
    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    ssh.connect(HOST, username="root", password=password, timeout=15)
    try:
        command = (
            f"cd {APP_DIR} && echo {encoded} | base64 -d > comp-pro.tmp.js && "
            f"COMP_EMAIL='{email}' node comp-pro.tmp.js; status=$?; rm -f comp-pro.tmp.js; exit $status"
        )
        _, stdout, stderr = ssh.exec_command(command)
        out = stdout.read().decode("utf-8", "replace").strip()
        err = stderr.read().decode("utf-8", "replace").strip()
        exit_code = stdout.channel.recv_exit_status()
        if out:
            print(out)
        if err:
            print(err, file=sys.stderr)
        if exit_code != 0:
            return exit_code
        try:
            record = json.loads(out.splitlines()[-1])
            print(f"Pro granted: {record['email']} (planTier={record['planTier']}, isPro={record['isPro']})")
        except (ValueError, IndexError, KeyError):
            pass
        return 0
    finally:
        ssh.close()


if __name__ == "__main__":
    sys.exit(main())
