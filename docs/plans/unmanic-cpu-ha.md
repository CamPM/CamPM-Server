# Plan: Unmanic (CT107) on CPU and movable by HA

Status: DRAFT Dec 2 2026. No changes made yet.

## Why
- Free the GTX 1660 Ti (6 GB VRAM) on node-b for a chat model in CT103.

## Facts (checked Dec 2 2026)
- CT107: node-b, 4 cores, 2 GB RAM, rootfs ha-zfs 12G (3 GB used).
- HA: ct:107 is already an HA service, state started. No replication job for 107.
- mp0: /mnt/pve/mediaNFS -> /mnt/media. No shared flag.
- GPU mount lines in 107.conf are marked optional, so CT107 starts without a GPU.
- Host and CT107 driver: 595.99.02. Host CPU: i5-10300H, 4 cores, 8 threads, shared with other guests.
- ha-pool on node-b: 76.2G used, 46.4G free.

## Steps
1. Owner: in the Unmanic web page, switch the encoder to CPU and set workers to 1. Run one job and confirm it finishes.
2. Back up the config: cp /etc/pve/lxc/107.conf /root/107.conf.bak-gpu
3. Check mediaNFS is mounted on all nodes: pvesm status (each node).
4. Add shared flag: pct set 107 -mp0 /mnt/pve/mediaNFS,mp=/mnt/media,shared=1  (UNPROVEN that this allows replication)
5. Replication job to node-c every 2 hours: pvesr create-local-job 107-0 node-c --schedule '*/2:00'
   Target is node-c, not node-a, because node-a RAM is tight.
6. Test an HA move: ha-manager migrate ct:107 node-c. Check Unmanic runs on CPU. Move it back.
7. Remove the four nvidia mount lines from 107.conf so Unmanic cannot use the GPU.

## Risks
- CPU encoding is slow and shares CPU with Jellyfin and HAOS. Start at 1 worker.
- On node-c, Unmanic competes with Authentik (CT110) and others.
- If replication refuses the mount, keep CT107 without a replica and tell the owner.

## Rollback
- pvesr delete 107-0
- pct set 107 -mp0 /mnt/pve/mediaNFS,mp=/mnt/media
- Restore /root/107.conf.bak-gpu and restart CT107. Switch Unmanic back to GPU in its web page.

## Status Dec 2 2026 (parked)
- Done: encoder libx265 on CPU, 1 worker (owner, in Unmanic). Replication job 107-0 to node-c every 2h works (72 s first sync). Raw lxc.mount.entry replaced mp0 because Proxmox refuses to replicate bind mounts. HA rule ha-ct107 widened to node-b:2,node-c:1 (old rule in /root/ha-ct107.bak.json on node-b).
- Blocked: ha-manager migrate ct:107 node-c still says "not allowed on target node", even after the rule change and a wait. Cause unknown.
- Not done: step 7 (remove the nvidia mount lines). GPU is free in practice because Unmanic uses the CPU encoder.
