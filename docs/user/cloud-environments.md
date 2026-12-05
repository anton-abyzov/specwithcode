# Cloud environments (Hetzner)

A cloud environment is a Linux machine that SpecWithCode creates in your own Hetzner Cloud account. It joins your fleet like any other machine, so threads can run there. You pay Hetzner directly; SpecWithCode adds no charge for the VM.

Open **Settings → Machines → Cloud environments** on the machine that should own the VMs, usually your laptop or desktop.

## 1. Give SpecWithCode a Hetzner token

1. In the [Hetzner Cloud Console](https://console.hetzner.cloud/), create a project used only by SpecWithCode. The app labels everything it makes (`managed-by=specwithcode`), but a dedicated project keeps its token away from your other servers.
2. In that project, open **Security → API tokens → Generate API token** and choose **Read & Write**.
3. Paste the token into **Hetzner API token** and press **Save token**. The app checks it with Hetzner first.

On a Mac the token is kept in your login Keychain; on Linux, or when the Keychain is locked, in the server's private secret store (a folder only your user can read). It is never sent to SpecWithCode servers, written to logs, or shown to agents, and no call returns it. **Remove token** deletes it.

## 2. Create an environment

Pick a name, a location and a size. Each size shows its hourly price in that location. Press **Create**.

The VM installs the same SpecWithCode version this machine runs, then links to your Connect account through this machine and joins your fleet. Creating needs:

- Connect turned on here, because the new VM links through this machine's Connect address.
- A Connect sign-in this machine can use. If this machine's server has no sign-in of its own, keep Settings open until the card says **Running**: the window hands over a fresh sign-in every 40 seconds while a VM waits.
- A free managed Connect link. Each linked cloud environment uses one, like a laptop. The card shows how many are in use, for example "Connect links: 2 of 3 in use".

At the limit, Create is turned off and the card offers your own route instead: free a slot (sleep or unlink another machine), or reach the VM over Tailscale or your own Cloudflare tunnel.

## 3. What the card shows

- State: Creating, Waiting to link, Running, Going to sleep, Sleeping, Waking, Destroying, or Stopped with the reason.
- Route: a Connect link (and whether it still holds a slot) or your own route.
- Cost: the hourly price while running and the monthly cap, the IPv4 address price, and the snapshot price while asleep.

## 4. Sleep and wake

Hetzner bills a server even when it is powered off, so **Sleep** takes a snapshot, waits until Hetzner confirms the snapshot is available, and only then deletes the server. If the snapshot fails, the server is kept. While asleep you pay only for the snapshot (about €0.014 per GB a month). Sleeping also frees the VM's managed Connect link.

**Wake** recreates the server from the snapshot under the same name. It keeps its fleet identity, so no new invitation is needed, and it links again (which needs a free slot).

Idle sleep is on by default after 30 minutes with no threads, routines or transfers running there. Change the minutes on the card, or turn it off. Idle sleep runs on the machine that owns the VM, and only while that machine is on: there is no hosted scheduler.

Sending work to a sleeping environment wakes it. The launch waits up to 50 seconds; if the VM is not up by then, it answers that the VM is still waking (or why it cannot wake, such as a full link limit), and you send the work again a minute or two later.

## 5. Destroy

**Destroy** asks you to type the environment's name. It refuses while threads run there unless you tick **Even if threads run there**. It then frees the Connect link, removes the VM from your fleet, and deletes the server, its snapshots and its Primary IPs in Hetzner, so nothing the app created keeps billing.

## Limits

- Only Hetzner Cloud so far.
- The VMs are managed from the machine that created them. Another machine of yours sees them as ordinary fleet machines.
- A Connect slot freed by Sleep or Destroy is released the next time this machine holds a Connect sign-in (an open Settings window is enough).
