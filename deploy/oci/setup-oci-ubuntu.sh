#!/usr/bin/env bash
set -euo pipefail

if (( EUID != 0 )); then
  printf '%s\n' 'Run this script with sudo.' >&2
  exit 1
fi

. /etc/os-release
if [[ "$ID" != ubuntu || "$VERSION_ID" != 24.04 ]]; then
  printf '%s\n' 'This setup targets Ubuntu 24.04.' >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl gnupg iptables
printf '%s\n' \
  'iptables-persistent iptables-persistent/autosave_v4 boolean false' \
  'iptables-persistent iptables-persistent/autosave_v6 boolean false' | debconf-set-selections
apt-get install -y iptables-persistent netfilter-persistent

swap_dir=/var/lib/fincopilot
swap_file="$swap_dir/swapfile"
swap_bytes=$((4 * 1024 * 1024 * 1024))
install -d -m 0700 "$swap_dir"
if [[ ! -f "$swap_file" ]]; then
  staged_swap=$(mktemp "$swap_dir/.swap.XXXXXXXX")
  trap 'rm -f -- "$staged_swap"' EXIT
  fallocate -l "$swap_bytes" "$staged_swap"
  mkswap "$staged_swap" >/dev/null
  mv -- "$staged_swap" "$swap_file"
  trap - EXIT
fi
if [[ $(stat -c '%s' "$swap_file") != "$swap_bytes" || $(blkid -p -s TYPE -o value "$swap_file") != swap ]]; then
  printf 'Expected a 4 GiB swapfile at %s\n' "$swap_file" >&2
  exit 1
fi
chmod 0600 "$swap_file"
if ! swapon --noheadings --show=NAME | grep -Fx -- "$swap_file" >/dev/null; then
  swapon "$swap_file"
fi
if ! grep -Eq "^[[:space:]]*$swap_file[[:space:]]" /etc/fstab; then
  printf '%s none swap sw 0 0\n' "$swap_file" >> /etc/fstab
fi

# Persist on first setup, before Docker can add transient forwarding rules.
firewall_changed=0
for firewall in iptables ip6tables; do
  for port in 80 443; do
    if ! "$firewall" -w -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then
      "$firewall" -w -I INPUT 1 -p tcp --dport "$port" -j ACCEPT
      firewall_changed=1
    fi
  done
done
if (( firewall_changed )) || [[ ! -f /etc/iptables/rules.v4 || ! -f /etc/iptables/rules.v6 ]]; then
  netfilter-persistent save
fi
systemctl enable netfilter-persistent

install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod 0644 /etc/apt/keyrings/docker.asc
cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${VERSION_CODENAME}
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF

curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key \
  | gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
  -o /etc/apt/sources.list.d/caddy-stable.list
chmod 0644 /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin caddy cron
# request_body max_size requires Caddy 2.10 or later.
systemctl enable --now docker caddy cron
docker compose version
caddy version
