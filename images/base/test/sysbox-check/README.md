# Sysbox check (T-11)

`run-check.sh` is the Sysbox must-pass check for Docker inside sandboxed agents. It runs against a built base image (`BASE=<ref>`) and tags it as the agent image; it never builds or installs anything.

## In CI

The Base image workflow (`.github/workflows/base-image-build.yml`, step `Sysbox smoke`) installs Sysbox CE v0.7.2 on each arch's GitHub runner and runs `BASE=<built ref> run-check.sh single`. The step is blocking. Results are printed by the `Sysbox smoke results` step from `/tmp/docker-inside-check/results.log`. The runner is a throwaway VM, so the installer's dockerd restart is safe. The runner user must be in the `docker` group (the default on GitHub runners).

The `parallel` mode is not run in CI.

## By hand

Run it on a separate Sysbox test VM, never on the factory host: a #1018 hang wedges every Sysbox container, and then `systemctl restart docker` hangs too. On the factory host that takes down the live Postgres until someone reboots.

- Same AMI and kernel as the factory host: Ubuntu 24.04, 7.0.0-1014-aws.
- For N=20: 8 vCPU / 32 GB (e.g. m7i.2xlarge) with 100 GB gp3.

Install Sysbox CE v0.7.2 (the file names and checksums are pinned; use the one for your arch):

```
sudo apt-get update && sudo apt-get install -y jq
# amd64
wget https://github.com/nestybox/sysbox/releases/download/v0.7.2/sysbox-ce_0.7.2.linux_amd64.deb
echo "50cde0e1124c2f028792ca66ab6b3949730ec38768dca1ef93d669802275ddd9  sysbox-ce_0.7.2.linux_amd64.deb" | sha256sum -c
# arm64
wget https://github.com/nestybox/sysbox/releases/download/v0.7.2/sysbox-ce_0.7.2.linux_arm64.deb
echo "b565c1ae4fbd4df4892e771edf121e4308db5b4699402b45768d00cda52ea2e9  sysbox-ce_0.7.2.linux_arm64.deb" | sha256sum -c

docker rm -f $(docker ps -aq)          # the installer may restart dockerd (test VM only)
sudo apt-get install -y ./sysbox-ce_0.7.2.linux_<arch>.deb
systemctl status sysbox sysbox-mgr sysbox-fs --no-pager
docker info -f '{{json .Runtimes}}'    # must list sysbox-runc
```

The installer adds `runtimes.sysbox-runc` to `/etc/docker/daemon.json`. If it also has to add `bip` or `default-address-pools`, it restarts dockerd; pick a pool that does not overlap the VPC (the docs' 172.31.0.0/16 is AWS's default-VPC CIDR).

Run:

```
BASE=<image ref> ./run-check.sh single                  # ~20 min
N=20 MINUTES=20 ./run-check.sh parallel                 # churn check, big VM
N=6 MINUTES=60 ./run-check.sh parallel                  # reduced run, same churn total
./run-check.sh cleanup
```

Results are in `/tmp/docker-inside-check/results.log`, plus `watch.log`, `compose.out`, `tc.out` and `p*.out`.
