# Rackpilot
Rackpilot is a centralized web dashboard for monitoring and managing Linux servers.

Servers are connected over SSH, giving administrators a clear view of availability, resource usage and active alerts. From the same interface, users can run jobs, access terminals and update connected servers. Rackpilot also provides role-based access for multiple users and an optional AI assistant for server insights.

## Docker on Linux

Choose one of the following setups. Both run the dashboard and supervisor as UID/GID 1000. Workers run separately. Building the image also builds the worker installer and update bundle. It does not update connected machines.

### Publishing the image

The [container workflow](.github/workflows/container.yml) runs on pushes to main or manually from GitHub Actions on main. It checks both Compose files and starts a disposable AMD64 container before publishing Linux AMD64 and ARM64 images to `ghcr.io/pxlvted/rackpilot` with the built-in GitHub token.

After the first successful run, the package owner must set the Rackpilot package visibility to **Public** in GitHub Packages for anonymous CasaOS pulls. Verify with `docker pull ghcr.io/pxlvted/rackpilot:latest` on a host without registry credentials. Both Compose files use `latest`. To pin a build, replace it with `sha-<full-commit-SHA>`.

### CasaOS

Prepare a private data directory on the CasaOS host before importing the app.

```sh
sudo install -d -m 700 -o 1000 -g 1000 /DATA/AppData/rackpilot/data
```

In CasaOS, open **Custom Install**, select **Import**, paste the contents of [docker-compose.casaos.yml](docker-compose.casaos.yml), and install. Keep host networking enabled. CasaOS pulls the image directly from GitHub Container Registry.

You can also run this configuration directly from the project folder with `sudo docker compose -f docker-compose.casaos.yml up -d`. Use only one method to manage the container.

### Standard Docker Compose

Run these commands from the project root with Docker Compose v2.

```sh
docker compose pull
docker compose up -d
docker compose logs --tail=50 rackpilot
```

[compose.yaml](compose.yaml) uses a Docker named volume for /data. Keep the same project name and volume across upgrades.

### First login and networking

Open `http://<server-LAN-IPv4>:3080/` using the numeric address printed in the container logs. Create the administrator immediately. Until setup is complete, keep access restricted to your own device. The first person to finish setup owns the dashboard.

Linux host networking lets Rackpilot identify the host's LAN and Tailscale interfaces. The controller listens on loopback. Its HTTP gateway accepts matching IP and port requests from the same private subnet on supported interfaces, or from Tailscale peers on the Tailscale interface. Use a trusted network. HTTP is unencrypted. Do not forward this port to the internet.

If the CasaOS tile fails, check the logged addresses and try the numeric LAN IP directly. A hostname or unsupported interface such as br0 may prevent access. If port 3080 is busy, change PORT and the CasaOS port_map to the same unused port before installing. Host networking needs no Docker port mapping.

### Data and upgrades

The profile in /data contains sensitive keys, accounts and server records. Back up the entire directory while the controller is stopped. A fresh volume starts a separate controller. To migrate, stop the original controller first, copy its complete profile into the empty data directory and ensure UID 1000 can read and write it. Keep the original backup. Windows-protected credentials may need to be entered again.

To update Rackpilot in CasaOS, pull the latest image and recreate the container with the same bind mount. For standard Compose, repeat the launch command. Avoid deleting the volume when removing or recreating the app.
