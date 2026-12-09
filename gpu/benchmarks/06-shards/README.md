# 6 · Holo shard flock (ozo)

Models `ozo/modules/holo` shard simulation (WASM/JS today): springs toward home/rosette, onset kicks, damping.

- **CPU** — JS twin of the AssemblyScript step loop  
- **GPU** — one thread per shard, 60 steps in one submit  

Production looks use ~500–1800 shards; this bench stresses **4096 × 60** to expose sim cost.
