# Share a computer

One Persi on a computer serves one person and one Persi account. This page
covers the three cases that look alike at first, and gives an administrator
checklist for the one that needs real setup: two people on one computer.

| Your case                                                | What to do                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------ |
| You changed Persi accounts on your own computer          | [Move the link to the new account](#you-changed-accounts)    |
| You have several subscriptions, such as two Claude plans | [Add a provider instance](#one-person-several-subscriptions) |
| Another person wants to use this computer too            | [Give them their own Persi](#two-people-on-one-computer)     |

## You changed accounts

A machine's Connect link belongs to the account that made it. A window signed
in to another account can neither link nor unlink it, so a new account cannot
take the machine from the old one's phones. To move the link:

1. Sign in to Persi on this computer with the **earlier** account.
2. Remove the link there. Either turn off **both** Persi remote access and the
   activity for phone notifications in **Settings → Machines → This machine →
   Advanced**, or open the account menu, choose **Manage account**, then
   **Machines**, and choose **Deregister** for this machine.
3. Sign out, and sign in with the new account. Turn on Persi remote access.

Turning off Persi remote access alone is not enough: while phone notifications
stay on, the link stays, and the machine still belongs to the earlier account.

On a command-line host, run as the computer's own user:

```bash
persi connect publish --disable   # stop phone notifications
persi connect logout              # turn off remote access and forget the sign-in
persi connect --headless          # sign in with the new account
```

## One person, several subscriptions

This works today. Add a second instance of the provider in **Settings →
Providers**, each with its own config folder and its own sign-in (for example
[a second Claude instance](./providers-claude.md)). A coordinator's work grant
can list single instances, so a machine can lend one sign-in and keep the
other. All of it stays inside your own OS user.

## Two people on one computer

Give the second person their own Persi. That means:

- **Their own OS user** on the computer, and one Persi instance in it. The
  operating system keeps files, processes and sign-in tokens apart.
- **Their own Persi account**, linked to their instance. Each account uses one
  link slot of its own.
- **Their own provider sign-ins.** Each person signs in to providers with their
  own plan. Check that plan's terms before letting anyone else's work run on it;
  Persi does not decide that for you.
- **A name and a port of their own**, set once: `persi service install --name
  "Second desk" --port 4123`. Both are kept across restarts and updates.
- **Connect, not Tailscale Serve**, for the second instance, and on a shared
  computer for the first one too. A Serve mapping forwards to a port number, and
  whoever holds that port during a restart receives the traffic.

### What not to do instead

- **Do not link one Persi to two accounts.** One instance is one OS user: both
  accounts would hold every project, token, secret and terminal of it, whatever
  the app's lists show. Persi refuses it on purpose.
- **Do not hand out a join line.** A join line made on this computer and
  redeemed on the other person's computer gives that computer the whole
  machine: every project, a terminal, and your provider sign-ins, which their
  agents would then spend. Join lines are for your own machines
  ([Add a machine](./add-a-machine.md)).
- **Do not count on the computer's administrator being kept out.** An
  administrator of the computer (anyone with sudo, or in the docker, lxd,
  incus-admin, libvirt or disk group) can read every user's files. The steps
  below keep two ordinary users apart, not a user from the administrator.

### What it costs

Two instances double the idle memory, and each service caps its own memory,
not the computer's. Running after logout needs linger, which only an
administrator can turn on. On macOS and Windows each person already gets their
own Persi when they log in to their own account; the levels below are for Linux.

## Choose a level

|                           | Level 1: own OS user, hardened                                | Level 2: own virtual machine                         |
| ------------------------- | ------------------------------------------------------------- | ---------------------------------------------------- |
| Shared with the owner     | Kernel, loopback, temp folder, process list, network identity | CPU and memory; network through a filtered bridge    |
| A takeover of her account | Reaches what the host settings below leave open               | Stays inside the guest, short of a hypervisor escape |
| Upkeep                    | Many host settings that each must stay right                  | 6 to 8 GB of memory, a disk image, setup once        |

**Choose Level 2** (or a separate computer) when this computer runs the
owner's main work. **Level 1** is acceptable between people who trust each
other, on a computer that holds nothing critical. A small rented server in the
other person's own account separates the most: no shared hardware, nothing for
the owner to keep right, and their own bill.

In the commands below, an **administrator** account runs everything with
`sudo`. `OWNER` is the owner's daily user and `GUEST` the second person's; set
both first:

```bash
OWNER=owner GUEST=guest
```

## Both levels: the owner is a standard user too

An agent runs shell commands as the user whose Persi it is. If that user can
become root, so can a takeover of that Persi account.

| Step                                                                  | Verify                                                                           |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| The owner's daily user has no `NOPASSWD:ALL` rule                     | `sudo grep -rn NOPASSWD /etc/sudoers /etc/sudoers.d/` lists no rule for `$OWNER` |
| The owner is in none of sudo, docker, lxd, incus-admin, libvirt, disk | `id "$OWNER"`; remove one with `sudo gpasswd -d "$OWNER" docker`                 |
| Administration happens from a separate administrator account          | `sudo -l -U "$OWNER"` prints "not allowed to run sudo"                           |

Each user then runs the read-only check, which changes nothing and never runs
sudo:

```bash
persi service status --shared
```

It prints pass or fail with the fix for: group membership, the home folder,
the Persi folders and service log, project folders another user can reach,
whether `/proc` hides other users' processes, a Tailscale Serve mapping to this
instance, a Switch listener, and other people who can log in.

## Level 1: own OS user, hardened

Do these in order. Each step has the command that proves it.

### 1. Private home folders, before the second user exists

```bash
sudo sed -i 's/^#\?HOME_MODE.*/HOME_MODE 0700/' /etc/login.defs
grep -q '^HOME_MODE' /etc/login.defs || echo 'HOME_MODE 0700' | sudo tee -a /etc/login.defs
sudo chmod 700 /home/*
```

Verify: `stat -c '%a %U %n' /home/*` shows `700` for every home.

### 2. A standard user with no privileged group and no sudo rule

```bash
sudo useradd --create-home --shell /bin/bash "$GUEST"
sudo passwd -l "$GUEST"     # no password login: she reaches her Persi through Connect
```

Verify: `id "$GUEST"` lists only her own group; `sudo -l -U "$GUEST"` prints
"not allowed to run sudo"; `passwd -S "$GUEST"` shows `L`.

### 3. No shared writable project or tool folder

Keep each person's projects inside their own home. Do not share a writable
`/srv`, `/opt`, `/usr/local` or a global npm, pip or toolchain folder.

Verify: `sudo find / -xdev -type d -perm -0002 ! -perm -1000 2>/dev/null` prints
nothing, and `find /usr/local /opt -perm -0020 2>/dev/null` prints nothing.

### 4. Connect, and no Tailscale Serve

Both instances use Persi remote access. Turn off any Serve mapping:

```bash
sudo tailscale serve reset
```

Verify: `tailscale serve status` shows no mapping, and `persi service status
--shared` passes **Tailscale Serve** for each user.

### 5. Firewall rules by OS user

Her traffic must not reach the owner's fixed loopback ports, the home network
or the tailnet, over IPv4 and IPv6. Her DNS (`127.0.0.53:53`) and her own
loopback listeners keep working. List the owner's fixed ports: his Persi port
(3773 below),
Switch (8318), the usage hub (8317), and any dev server or database he keeps on
a fixed port.

Save as `/etc/nftables.d/persi-share.nft`:

```nft
table inet persi_share {
  set owner_ports {
    type inet_service
    elements = { 3773, 8317, 8318 }
  }
  chain output {
    type filter hook output priority 0; policy accept;
    meta skuid "guest" ip daddr 127.0.0.53 meta l4proto { tcp, udp } th dport 53 accept
    meta skuid "guest" ip daddr 127.0.0.0/8 tcp dport @owner_ports drop
    meta skuid "guest" ip6 daddr ::1 tcp dport @owner_ports drop
    meta skuid "guest" ip daddr { 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, 100.64.0.0/10 } drop
    meta skuid "guest" ip6 daddr { fc00::/7, fe80::/10 } drop
  }
}
```

Replace `guest` with her user name and the ports with the owner's. Load it now
and at every boot:

```bash
echo 'include "/etc/nftables.d/*.nft"' | sudo tee -a /etc/nftables.conf
sudo nft -f /etc/nftables.d/persi-share.nft
sudo systemctl enable nftables
```

Verify, as her (`sudo machinectl shell "$GUEST@"`):

- `curl -m 3 http://127.0.0.1:3773/` fails (the owner's port is dropped);
- `curl -m 3 http://192.168.1.1/` and `curl -m 3 http://100.100.100.100/` fail;
- `getent hosts example.com` answers, and `curl -sI https://example.com` works.

As the administrator, `sudo nft list table inet persi_share` shows the rules
after a reboot.

The owner's Persi port is the one in `persi service status` (**Port**); the
owner sets a fixed one with `persi service install --port`.

### 6. Hide other users' processes

```bash
GROUP=$(id -gn "$OWNER")
echo "proc /proc proc defaults,hidepid=invisible,gid=$GROUP 0 0" | sudo tee -a /etc/fstab
sudo mount -o remount /proc
```

Verify: `findmnt -no OPTIONS /proc` shows `hidepid=invisible`; as her, `ps -u
"$OWNER"` shows nothing. If a system service stops working, add its user to
that group.

### 7. Limits she cannot leave

Cap her slice, and let only the owner and the administrator schedule cron and
at jobs, which would otherwise run outside her slice:

```bash
sudo systemctl set-property "user-$(id -u "$GUEST").slice" MemoryMax=8G CPUQuota=200% TasksMax=2000
printf '%s\n' root "$OWNER" | sudo tee /etc/cron.allow /etc/at.allow
```

Verify: `systemctl show "user-$(id -u "$GUEST").slice" -p MemoryMax -p TasksMax`
shows the limits; as her, `crontab -l` and `atq` say she is not allowed.

### 8. A disk quota, and bounded `/tmp` and `/dev/shm`

```bash
sudo setquota -u "$GUEST" 50G 55G 0 0 /home        # needs quotas on /home's file system
echo 'tmpfs /tmp tmpfs size=4G,mode=1777,nosuid,nodev 0 0' | sudo tee -a /etc/fstab
echo 'tmpfs /dev/shm tmpfs size=2G,mode=1777,nosuid,nodev 0 0' | sudo tee -a /etc/fstab
```

Reboot to apply both mounts.

Verify: `sudo quota -u "$GUEST"` shows the limit; `findmnt -no SIZE,OPTIONS /tmp
/dev/shm` shows both sizes.

### 9. No SSH key, no tailnet membership, no graphical login

```bash
echo "DenyUsers $GUEST" | sudo tee /etc/ssh/sshd_config.d/persi-share.conf
sudo systemctl reload ssh
```

Verify: `sudo sshd -T | grep -i denyusers` names her; `sudo ls
/home/"$GUEST"/.ssh` has no `authorized_keys`; her password is locked (step 2),
so the login screen cannot sign her in; she has no Tailscale account on this
computer and step 5 keeps her off the tailnet.

### 10. System updates

```bash
sudo apt install unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades
```

Verify: `systemctl is-enabled unattended-upgrades` prints `enabled`. A standard
user is only as contained as the kernel is patched.

### 11. Set up her Persi

As her (`sudo machinectl shell "$GUEST@"`):

```bash
curl -fsSL https://persi.dev/install.sh | bash
persi service install --name "Second desk" --port 4123
persi connect --headless     # prints a link and a code; she approves on her own device
persi pair --owner           # one-time owner link for her first device, printed here only
```

The administrator turns on linger once, so her Persi starts at boot:

```bash
sudo loginctl enable-linger "$GUEST"
```

Verify: as her, `persi service status` shows her name, port and `Linger: on`,
and `persi service status --shared` passes every line it can. As the owner, the
same two commands show his own name and port.

Do not run Switch on a computer you share with someone you would not show your
subscription list to: it answers any local user. On Linux, Persi uses Switch
only when every listener on its port is its own user's. On macOS and Windows
Persi cannot see who owns a local port, so it uses whatever answers there, as
before; the same goes for Figma desktop's local server, which answers any user
of the Mac.

HTML renders go out through a short-lived local proxy that connects as the
user who started the render. On Linux it serves only that user's own
processes. On a Mac shared with someone else, another local user who finds
its port while a render runs can browse the internet through it as you, so
render HTML there only when you trust everyone signed in to the Mac.

### Level 1 cut-off

To end her access, as the administrator:

```bash
sudo loginctl disable-linger "$GUEST"
sudo pkill -9 -u "$GUEST"
sudo usermod -L -s /usr/sbin/nologin "$GUEST"
sudo crontab -r -u "$GUEST"
for job in $(sudo atq | awk -v u="$GUEST" '$NF == u { print $1 }'); do sudo atrm "$job"; done
sudo rm -f /home/"$GUEST"/.ssh/authorized_keys
sudo find /tmp /var/tmp /dev/shm -xdev -user "$GUEST" -delete
sudo mv /home/"$GUEST"/.specwithcode /home/"$GUEST"/.specwithcode.disabled
```

Then revoke anything she holds on the owner's Persi: **Revoke** under
**Settings → Machines → Who can run work here**, and **Remove** for any device
of hers he approved. Her Connect link belongs to her account: `pkill` stopped
her cloudflared and moving her Persi folder aside keeps it from starting again,
while she chooses **Deregister** for the machine under **Manage account** in her
own account.

Verify: `pgrep -u "$GUEST"` prints nothing; `loginctl show-user "$GUEST"` fails
or shows `Linger=no`; `passwd -S "$GUEST"` shows `L`.

## Level 2: own virtual machine on the same computer

She gets a KVM guest with its own kernel, filesystem and loopback, behind a
bridge that reaches only the internet. She has no account on the host.

### 1. Install KVM without giving anyone the libvirt group

```bash
sudo apt install qemu-kvm libvirt-daemon-system virtinst
sudo gpasswd -d "$OWNER" libvirt 2>/dev/null; sudo gpasswd -d "$OWNER" kvm 2>/dev/null
```

The package may add the installing user to `libvirt`, which is root in
practice. Verify: `id "$OWNER"` lists neither `libvirt` nor `kvm`, and `getent
group libvirt` has no members. Manage the guest with `sudo virsh` from the
administrator account.

### 2. A bridge with DHCP only, and a public resolver

Save as `persi-guest-net.xml`:

```xml
<network xmlns:dnsmasq="http://libvirt.org/schemas/network/dnsmasq/1.0">
  <name>persi-guest</name>
  <forward mode="nat"/>
  <bridge name="virbr-persi" stp="on" delay="0"/>
  <dns enable="no"/>
  <ip address="192.168.150.1" netmask="255.255.255.0">
    <dhcp><range start="192.168.150.10" end="192.168.150.50"/></dhcp>
  </ip>
  <dnsmasq:options>
    <dnsmasq:option value="dhcp-option=option:dns-server,1.1.1.1,9.9.9.9"/>
  </dnsmasq:options>
</network>
```

```bash
sudo virsh net-define persi-guest-net.xml
sudo virsh net-start persi-guest && sudo virsh net-autostart persi-guest
```

Verify: `sudo virsh net-info persi-guest` shows `Active: yes` and `Autostart:
yes`; inside the guest, `resolvectl status` lists `1.1.1.1` and `9.9.9.9`.

### 3. Host rules for the bridge

The host accepts nothing from the bridge but DHCP, and forwards the guest only
to the internet interface (`WAN`, such as `enp1s0`; find it with `ip route show
default`), never to `tailscale0` or `docker*`. Save as
`/etc/nftables.d/persi-vm.nft`, with `enp1s0` replaced:

```nft
table inet persi_vm {
  chain input {
    type filter hook input priority -10; policy accept;
    iifname "virbr-persi" udp dport 67 accept
    iifname "virbr-persi" drop
  }
  chain forward {
    type filter hook forward priority -10; policy accept;
    iifname "virbr-persi" ip daddr { 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10, 169.254.0.0/16, 127.0.0.0/8 } drop
    iifname "virbr-persi" ip6 daddr { fc00::/7, fe80::/10, ::1 } drop
    iifname "virbr-persi" oifname != "enp1s0" drop
  }
}
```

```bash
grep -q nftables.d /etc/nftables.conf || echo 'include "/etc/nftables.d/*.nft"' | sudo tee -a /etc/nftables.conf
sudo nft -f /etc/nftables.d/persi-vm.nft && sudo systemctl enable nftables
```

Verify from inside the guest: `curl -m 3 http://192.168.150.1/` (the host),
`curl -m 3 http://192.168.1.1/` (the home network) and `curl -m 3
http://100.100.100.100/` (the tailnet) all fail; `curl -sI https://example.com`
works. On the host, `sudo nft list table inet persi_vm` shows the rules after a
reboot.

### 4. Create the guest, with no shared folder or device

Download the Ubuntu Server ISO from ubuntu.com, then install over the serial
console:

```bash
sudo virt-install --name persi-guest --memory 8192 --vcpus 4 \
  --disk size=60 --os-variant ubuntu24.04 --network network=persi-guest \
  --graphics none --extra-args 'console=ttyS0' \
  --location ubuntu-24.04-live-server-amd64.iso,kernel=casper/vmlinuz,initrd=casper/initrd
sudo virsh autostart persi-guest
```

Verify: `sudo virsh dumpxml persi-guest | grep -E '<filesystem|<hostdev|<graphics'`
prints nothing; `sudo virsh dominfo persi-guest` shows `Autostart: enable`; after
a host reboot, `sudo virsh list` shows it running.

### 5. Her Persi inside the guest

The guest is hers; she administers it. Inside it, as her user:

```bash
curl -fsSL https://persi.dev/install.sh | bash
persi service install --name "Second desk"
persi connect --headless
persi pair --owner
sudo loginctl enable-linger "$USER"
```

Verify: `persi service status` shows `Linger: on`. A guest has its own machine
id, so its link is a separate machine on her account.

### Level 2 cut-off

```bash
sudo virsh destroy persi-guest
sudo virsh autostart --disable persi-guest
```

Verify: `sudo virsh list --all` shows it shut off with autostart disabled. Her
Connect link is hers: she chooses **Deregister** for the guest under **Manage
account**. Its disk image stays until the owner decides what to do with it.

## Both levels: Connect is not the off switch

Turning off Persi remote access, or deregistering a machine, ends the route
from phones and browsers. It does not remove a compromised OS user or guest:
processes already running keep running. Use the cut-off for your level.
