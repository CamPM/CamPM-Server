# Storage map (as of Dec 1 2026)

Where things live, what is backed up, and the limits. Facts come from pvesm, zpool, zfs and /etc/pve on Dec 1 2026. Container locations can change with HA.

## Disks and pools
- Homelab NVMe (233 GB, Crucial P2, no DRAM cache): Proxmox root 68 GB (17% used), swap 8 GB, and ha-pool 140 GB.
- ha-pool (storage ha-zfs, all 3 nodes): container disks and VM 101. 45 GB used (32%).
- tank (storage tank-zfs, Homelab only): ONE WD Blue 3 TB hard drive (WD30EZRZ, believed 5400 rpm). No mirror. Mounted at /mnt/disk2. 2.72 TB total, 2.08 TB written (76%), 658 GB free by zpool.
- backup (pool on node-b): holds the syncoid copy and the vzdump folder /backup/vzdump, shared to the cluster as NFS storage backup-nfs.

## What is on tank
- Media: 1.9 TB, in the top dataset at /mnt/disk2/external_sub/Media. TV 942 GB, Movies 570 GB, Music 238 GB, Games 87 GB. Shared by NFS as mediaNFS (read-write, 192.0.2.0/24 and the Tailscale range, no_root_squash).
- tank/protected: 164 GB, many datasets. Snapshotted and copied (see below).
  - opencloud 84 GB (/mnt/disk2/opencloud_sub), used by CT109.
  - pictures and videos 20 GB.
  - per-person folders (4 datasets), about 61 GB.
  - vaultwarden 1 MB, templates, images (empty). CT104 uses its own disk on ha-zfs. What the tank vaultwarden dataset is for is not confirmed.
- VM 200 disks (thick, fully reserved): OS 128 GB (27 GB written), games 200 GB (82 GB written), EFI 3 MB, TPM 6 MB. About 224 GB is reserved but unwritten.
- Small leftovers: unmanic-hold 2.1 GB, backup_staging 0.8 GB, unmanic-test 0.6 GB. Other folders under /mnt/disk2 are empty.

## Why space looks tight
- zpool says 76% used (written data). df says 85% with 345 GB free, because VM 200 reserves 224 GB it has not written.
- Keep written data under 80% (about 2.18 TB). Do not add large disks to tank.
- Thin-provisioning VM 200 would free about 224 GB of accounting space. Risk: the VM could fail to write if the pool ever fills. Not done.

## Snapshots, copies and backups
- Sanoid (every 15 min): tank/protected only. Daily 14, weekly 4, monthly 3.
- Syncoid on node-b: syncoid-protected.timer, daily 03:30, pulls tank/protected to backup/protected. Takes under a minute.
- vzdump to backup-nfs: backup-ct104, daily 02:00, guests 100,102,103,104,105,108,109,110,111, keep 7 daily and 2 weekly. backup-weekly, Sunday 05:30 (moved from 03:30 on Nov 28 2026), guests 106 and 107, keep last 2.
- NOT covered: Media (no snapshots, no copy, one disk, no mirror), VM 200 (games are re-downloadable), VM 101 Home Assistant (not in either vzdump job; check its own backups).

## Guest disks (ha-zfs unless noted)
- Containers: 100 (2 GB), 102 (50 GB), 103 (16 GB), 104 (8 GB + 2 GB vault data), 105 (16 GB), 106 (20 GB), 107 (12 GB), 108 (12 GB), 109 (16 GB), 110 (16 GB), 111 (8 GB). VM 101: 32 GB.
- Bind mounts: CT102, 105 and 107 mount mediaNFS. CT106 mounts all of /mnt/disk2, so it stays on Homelab. CT109 mounts opencloud_sub (backup=0). CT103 mounts the Mac share.
- Replication (ha-zfs): every 15 min for 100 and 110, hourly for 104 and 108, every 2 h for 101, 102, 105 and 111. Not replicated: 103, 106, 107, 109 (bind mounts) and VM 200 (GPU).

## Measured performance note
- tank is one spinning disk. During the No Man's Sky shader step the games disk read 70 to 90 MB/s and the game hung. Fix: Steam setting "Allow background processing of Vulkan shaders" is OFF.

## Open items
- Decide how to protect Media.
- Keep tank written data under 80%.
- Confirm VM 101 backups.
