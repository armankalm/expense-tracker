#!/usr/bin/env bash
# Hardening of a fresh Hetzner server (Ubuntu 24.04) against automated scans of default ports.
#
#   sudo SSH_PORT=2222 bash harden.sh            # stage 1: new SSH port is added, 22 stays open
#   ssh -p 2222 root@<ip>                         # check from your computer that the new port works
#   sudo SSH_PORT=2222 bash harden.sh --finalize  # stage 2: port 22 is closed for good
#
# What it does:
#   - SSH: key-only login, no passwords, non-default port, at most 3 attempts per connection
#   - ufw: everything incoming is denied except SSH, 80, 443 (tcp) and 443 (udp, HTTP/3)
#   - fail2ban: bans IPs that brute-force SSH; repeat offenders get longer bans
#   - unattended-upgrades: security updates install automatically
#   - kernel: SYN cookies, no ICMP redirects, no source routing, martian logging
#
# Postgres and the API are not published by docker-compose: only Caddy listens on 80/443.
# Docker writes its own iptables rules and bypasses ufw, so never add "ports:" to db or api.
set -euo pipefail

SSH_PORT="${SSH_PORT:-2222}"
FINALIZE=0
[[ "${1:-}" == "--finalize" ]] && FINALIZE=1

if [[ $EUID -ne 0 ]]; then echo "Run as root (sudo)"; exit 1; fi
if ! [[ "$SSH_PORT" =~ ^[0-9]+$ ]] || (( SSH_PORT < 1024 || SSH_PORT > 65535 )) || (( SSH_PORT == 22 )); then
  echo "SSH_PORT must be a number 1024-65535 and not 22"; exit 1
fi
# Without a key we would lock ourselves out after disabling passwords
if [[ ! -s /root/.ssh/authorized_keys ]] && ! compgen -G "/home/*/.ssh/authorized_keys" >/dev/null; then
  echo "No authorized_keys found: add your SSH key first, otherwise you lose access"; exit 1
fi

write_sshd() {
  local ports="$1"
  {
    echo "# Managed by harden.sh"
    for p in $ports; do echo "Port $p"; done
    cat <<'CONF'
PermitRootLogin prohibit-password
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
PubkeyAuthentication yes
MaxAuthTries 3
LoginGraceTime 20
MaxStartups 10:30:60
X11Forwarding no
AllowAgentForwarding no
ClientAliveInterval 300
ClientAliveCountMax 2
CONF
  } > /etc/ssh/sshd_config.d/10-hardening.conf
  sshd -t
  # Ubuntu 24.04 starts sshd via ssh.socket: the port is taken from sshd_config by a systemd generator
  systemctl daemon-reload
  if systemctl is-active --quiet ssh.socket; then systemctl restart ssh.socket; fi
  systemctl restart ssh
}

write_fail2ban() {
  local ports="$1"
  cat > /etc/fail2ban/jail.d/sshd.local <<CONF
[DEFAULT]
bantime = 1h
bantime.increment = true
bantime.maxtime = 1w
findtime = 10m
maxretry = 4
backend = systemd

[sshd]
enabled = true
port = ${ports// /,}
CONF
  systemctl enable --now fail2ban >/dev/null
  systemctl restart fail2ban
}

if (( FINALIZE )); then
  echo "==> Closing port 22"
  write_sshd "$SSH_PORT"
  ufw delete limit 22/tcp >/dev/null 2>&1 || true
  ufw delete allow 22/tcp >/dev/null 2>&1 || true
  write_fail2ban "$SSH_PORT"
  ufw status verbose
  echo "Done. SSH only on port $SSH_PORT. Also remove 22 from the Hetzner Cloud Firewall."
  exit 0
fi

echo "==> Packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get upgrade -yq
apt-get install -yq ufw fail2ban unattended-upgrades

echo "==> Automatic security updates"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
CONF

echo "==> SSH on ports 22 and $SSH_PORT (22 is closed by --finalize)"
write_sshd "22 $SSH_PORT"

echo "==> Firewall"
ufw --force reset >/dev/null
ufw default deny incoming
ufw default allow outgoing
ufw limit "$SSH_PORT/tcp" comment 'ssh'
ufw limit 22/tcp comment 'ssh (temporary)'
ufw allow 80/tcp comment 'http, ACME'
ufw allow 443/tcp comment 'https'
ufw allow 443/udp comment 'http3'
ufw --force enable

echo "==> fail2ban"
write_fail2ban "22 $SSH_PORT"

echo "==> Kernel network settings"
cat > /etc/sysctl.d/99-hardening.conf <<'CONF'
net.ipv4.tcp_syncookies = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv6.conf.all.accept_source_route = 0
net.ipv4.conf.all.log_martians = 1
net.ipv4.icmp_echo_ignore_broadcasts = 1
CONF
sysctl --system >/dev/null

ufw status verbose
echo
echo "Now check from your computer:  ssh -p $SSH_PORT root@<ip>"
echo "If it works:                   sudo SSH_PORT=$SSH_PORT bash harden.sh --finalize"
