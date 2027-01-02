# Running NCLEX Trainer on Amazon Web Services

This sets the app up on one Amazon Lightsail server with your own domain. Terraform, run on your Windows computer, makes the server and everything around it; the rest is done in a web browser. You need an AWS account already. Allow about an hour, plus waiting.

**Keep secrets out of chat and GitHub.** Your Claude API key, your AWS password and database dumps go only where this guide says. Don't paste them into a chat, an issue, a pull request or a file in the repository. Keep your AWS account number, server address and bucket name out of public places too.

**If this is not the maintainer's server,** work from your own fork. In `setup.sh`, `update.sh`, `lib.sh` and `compose.yml` in this folder, change `dimitriderose` to your GitHub name, and do the same in step 7's command. Otherwise your server installs whatever the maintainer publishes. Also replace the privacy policy (`frontend/src/pages/PrivacyPage.tsx`), which covers only the maintainer's copy.

## What you get and what it costs

| What | About per month (US dollars) |
|---|---|
| Server: Linux, 4 GB memory, 2 vCPUs, 80 GB disk, with a public IPv4 address | $24 |
| Backup bucket: 5 GB | $1 |
| Static IP, while attached to the server | free |
| Terraform's state bucket | a few cents |

Prices are from AWS's [pricing page](https://aws.amazon.com/lightsail/pricing/) in January 2027; check it. Claude use is billed separately by Anthropic, and your domain by its registrar.

The server looks for a new version every 5 minutes, backs up the database every night, and installs Ubuntu's security updates by itself (restarting at about 09:30 UTC when one needs it). The [technical design](../../docs/NCLEX_Trainer_TDD.md#12101-on-aws) has a diagram of how it fits together.

## Before you start

- Under the repository's **Actions** tab on GitHub, the latest **Publish** run has a green tick. It runs after **Tests** passes on `main`.
- You have your domain in Cloudflare.
- You have a Claude API key from [console.anthropic.com](https://console.anthropic.com).
- Your AWS account is on the **paid** plan. An account on the free plan [closes by itself](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html) after six months or when its credits run out, and the app and its data go with it.

### Check that the three images are public (once)

The server downloads the app without signing in to GitHub, so `nclex-backend`, `nclex-frontend` and `nclex-speech` must be public. The maintainer's were public after the first **Publish** run, but [GitHub says](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility) that a new package can start private. Open the **Packages** tab of your GitHub profile. For each of the three that is marked **Private**:

1. Click the package's name.
2. On the right, click **Package settings**.
3. At the bottom, under **Danger Zone**, click **Change visibility**.
4. Choose **Public**, type the package name to confirm, and click **I understand the consequences, change package visibility**.

A public package cannot be made private again. The images hold only what is already public in the repository, and none of your keys.

## 1. Install the tools (once)

Open PowerShell and install Terraform, the AWS command line tool and Git, skipping any you have:

```powershell
winget install Hashicorp.Terraform
winget install Amazon.AWSCLI
winget install Git.Git
```

Close PowerShell and open it again. `terraform version` must show 1.10 or later. Get a copy of this repository, or update the one you have (`git pull`). The textbooks are not needed for this:

```powershell
git clone https://github.com/dimitriderose/nclex.git
cd nclex
```

## 2. Sign in to AWS

The AWS tools keep each sign-in under a name, called a profile. **Wherever this guide says `your-profile`, use the name of yours.** If you have none, `aws configure sso --profile your-profile` makes one.

Always name the profile. Without it, the AWS tools use the default one, which may be another account.

```powershell
aws sso login --profile your-profile
aws sts get-caller-identity --profile your-profile
```

The second command shows the account's 12-digit number. Check it is the account you mean, and note it. It is not committed anywhere: this repository is public.

## 3. Make the state bucket (once)

Terraform keeps a record of what it made, called the state. This first step makes a private, encrypted S3 bucket for it.

```powershell
cd infra\bootstrap
copy terraform.tfvars.example terraform.tfvars
notepad terraform.tfvars
```

Put in your account number and profile, and save. Git ignores this file. To use another Region than `us-east-1`, also add a line `region = "..."`. Then:

```powershell
terraform init
terraform plan "-out=tfplan"
terraform apply tfplan
```

The plan must say `7 to add, 0 to change, 0 to destroy`. The last line of the apply shows `state_bucket`.

This step's own record is the file `terraform.tfstate` in `infra\bootstrap`. Keep a copy somewhere safe.

## 4. Make the server

```powershell
cd ..\envs\production
copy terraform.tfvars.example terraform.tfvars
notepad terraform.tfvars
```

Put in the account number, the profile, and the email address for billing alerts. If you chose another Region in step 3, add the same `region = "..."` line here, and use it in place of `us-east-1` in the first command below. Then connect Terraform to the state bucket, putting your account number in place of `ACCOUNT`:

```powershell
terraform init "-backend-config=bucket=nclex-tfstate-ACCOUNT" "-backend-config=region=us-east-1" "-backend-config=profile=your-profile"
terraform plan "-out=tfplan"
```

Read the plan before going on. The first time it must say `7 to add, 0 to change, 0 to destroy`, and every name starts with `nclex`. Then:

```powershell
terraform apply tfplan
```

It makes:

- `nclex-production`: Ubuntu 24.04, 4 GB memory, 2 vCPUs, 80 GB disk, with an IPv4 address only;
- a static IP, so the address never changes;
- the firewall: ports 80 and 443 for everyone (and UDP 443, for faster connections), and SSH only from the terminal inside the Lightsail console;
- a private 5 GB bucket for backups, attached to the server so that it needs no keys;
- a **billing alert**: an email if the month's Lightsail cost passes, or looks likely to pass, $30. It counts everything on Lightsail in the account, and nothing else, so Claude, your domain and other AWS services are not in it. It is a warning only: nothing is stopped.

The apply ends with `static_ip`, `bucket_name` and the next steps. `terraform output` shows them again.

## 5. Check the firewall (once)

In the [Lightsail console](https://lightsail.aws.amazon.com/), open `nclex-production`, then the **Networking** tab. **SSH** must be restricted to Lightsail's browser terminal, not open to all addresses, and there should be no IPv6 firewall. If SSH is open to all, choose to edit it, **Restrict to IP address**, **Allow Lightsail browser SSH/RDP**, with no address.

Don't add firewall rules in the console: the next `terraform apply` removes them. Change `infra/envs/production/main.tf` instead.

## 6. Point your domain at the server

In the [Cloudflare dashboard](https://dash.cloudflare.com/), choose your domain, then **DNS** > **Records**.

1. Delete any existing `A`, `AAAA` or `CNAME` record for the name you are using.
2. Choose **Add record**. **Type**: `A`. **Name**: `@` (the domain itself). **IPv4 address**: the `static_ip` from step 4. **Proxy status**: **DNS only** (a grey cloud). Choose **Save**.

**Don't turn the proxy on (orange cloud).** Through Cloudflare's proxy every student would appear to come from Cloudflare's addresses, so sign-in limits would be shared and the activity log would be wrong. Cloudflare would also read all the traffic, which the privacy policy does not say, and it cuts off requests that take longer than some of Claude's.

Don't add an `AAAA` record: the server has no IPv6 address, as over IPv6 it could not see a visitor's real one.

## 7. Run the setup

In the Lightsail console, open `nclex-production` and choose **Connect using SSH**. A terminal opens in your browser. Paste this one line and press Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/dimitriderose/nclex/main/deploy/aws/setup.sh -o setup.sh && sudo bash setup.sh
```

It asks three things:

- **Your domain**, such as `example.org`, without `https://`.
- **The bucket's name**: `bucket_name` from step 4.
- **Your Claude API key.** Nothing shows as you paste it. That is on purpose.

It makes the database password and sign-in secret itself, and keeps everything in `/etc/nclex/nclex.env`, which only the server's administrator can read. The first run takes 10 to 20 minutes. It ends with **Done**.

If it stops with an error, fix what it names and run `sudo bash setup.sh` again. It is safe to repeat and keeps your existing secrets.

## 8. Check it

1. Open `https://` followed by your domain. The first certificate can take a minute or two after the DNS record is set.
2. In the server's terminal, get the private link for creating an account:

   ```bash
   sudo nclex link
   ```

   Open it and create your account. (Skip this and the next step if you are about to move your data, which brings your account with it.)
3. Approve your account and make it the administrator:

   ```bash
   sudo nclex admin you@example.com
   ```

4. Sign in, and set up two-factor sign-in when asked. Keep the recovery codes somewhere other than your phone. Under **Admin** > **Content**, refresh the sources (about 10 minutes).
5. Under **Admin** > **Users**, copy the sign-up link and send it to the person who should join, then approve their account there.
6. `sudo nclex status` should show five services, all `healthy`.

## Moving your data from your Windows computer

This copies the accounts and studying from the app running on your PC with `docker compose`. It **replaces** everything on the server.

1. On the PC, open PowerShell in the repository folder, with the app running, and run these one at a time:

   ```powershell
   docker compose exec postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f /tmp/nclex.dump'
   docker compose cp postgres:/tmp/nclex.dump nclex-windows.dump
   docker compose exec postgres rm /tmp/nclex.dump
   ```

   Don't use `>` to save the file: PowerShell would damage it.

2. In the Lightsail console: **Storage**, your bucket, the **Objects** tab, then **Upload** > **File**, and choose `nclex-windows.dump`.
3. In the server's terminal:

   ```bash
   sudo nclex restore nclex-windows.dump
   ```

   Type `yes` when asked. At the end, press Enter to delete the upload from the bucket.

4. Delete `nclex-windows.dump` from your PC. It holds everyone's data and must never go into the repository.

Sign in with the same email and password. Passkeys made on `localhost` don't work on the domain; add new ones in **Settings**. Stop using the copy on the PC, or the two will drift apart.

## Backups and restoring

A backup is made every night, before every update and before every restore. Copies older than 30 days are removed, but never when the newest backup failed, and the last three are always kept.

```bash
sudo nclex backup                 # back up now
sudo nclex restore                # list the backups
sudo nclex restore nclex-20270110T083000Z-nightly.dump
```

A restore asks first, backs up the current data, and stops the app for a minute or two. It also replaces the sign-up link, so that an old link cannot come back: **send the new one** (`sudo nclex link`) to anyone who has not signed up yet. If the app does not start on the restored data, the current data is put back.

Restoring an old backup also brings back accounts that were deleted after it was made. Delete those again.

**If the server is lost** (deleted, or broken beyond repair), make a new one as under "Rebuilding the server" below, then run `sudo nclex restore` and choose the newest backup from before the loss. Do it within a few days, while nightly backups of the empty app are few. Codes from authenticator apps don't work on a new server, as they were stored with the old server's secret: sign in with a passkey or recovery code, or see "If you lose your phone" below.

Once a month, check that `sudo nclex restore` shows a backup from last night.

## If you lose your phone

Sign in with your password and a recovery code. If those are gone too, and nobody else is an administrator, run this on the server:

```bash
sudo nclex reset-two-factor you@example.com
```

You are signed out everywhere, and only your password is needed until you set up two-factor sign-in again, so do that straight away. For anyone else, use **Reset two-factor sign-in** in **Admin** > **Users**.

## Rebuilding the server

The database is on the server's disk, so a new server starts empty. Terraform refuses to replace it by accident: a change that would need a new server makes the plan fail, and a different `blueprint_id` (operating system) only prints a warning. To replace it on purpose:

1. If the old server still works, `sudo nclex backup`.
2. In `infra\envs\production\main.tf`, under `aws_lightsail_instance`, change `prevent_destroy = true` to `false`. To get a different operating system too, also take `blueprint_id` out of `ignore_changes`.
3. In `infra\envs\production`:

   ```powershell
   aws sso login --profile your-profile
   terraform plan "-replace=aws_lightsail_instance.server" "-out=tfplan"
   terraform apply tfplan
   ```

   The plan replaces the server, its firewall and its attachments. Check that it shows the `blueprint_id` you want. **It must not replace or destroy `aws_lightsail_bucket.backups` or `aws_lightsail_static_ip.server`.** If the server is already gone, leave out `-replace`.
4. Undo the edit to `main.tf` (`git checkout main.tf`).
5. Do steps 5 and 7 again, then restore the newest backup from before the change. The address and DNS record stay the same.

## Changing what Terraform made

Sign in, then in `infra\envs\production` run `terraform plan "-out=tfplan"`, read it, and `terraform apply tfplan`. On a new computer, run step 4's `terraform init` first and make `terraform.tfvars` again.

## Updates

Nothing to do. When a pull request is merged into `main` and **Tests** passes, **Publish** builds it, and the server installs it within about 5 minutes: it backs up, switches, and checks the app is healthy. The app is unavailable for a minute or so while it switches.

If the new version is not healthy, the server goes back to the previous one and doesn't try that version again. A later version is tried as usual.

```bash
sudo nclex update-log             # what happened
sudo nclex update                 # look now
```

To try a rejected version again (for example, if the server was short of memory at the time): `sudo rm /var/lib/nclex/state/failed`, then `sudo nclex update`.

A version that changed the database keeps the change after going back. If something is wrong with the data afterwards, restore the backup ending in `-update.dump` from just before.

## Changing a setting

To change the Claude key or domain: `sudo nano /etc/nclex/nclex.env`, change the value between the quotes, save with Ctrl+O, Enter, Ctrl+X, then `sudo nclex update`. For a new domain, change the DNS record first. Existing passkeys stop working, so before the change, set up an authenticator app in Settings if you have only a passkey, and ask others to.

To turn on email, first add the provider to "Who receives it" in the privacy policy. Then add its settings to the same file (`RESEND_API_KEY` and `EMAIL_FROM`, or `SMTP_HOST` and the rest; see `.env.example`) and run `sudo nclex update`. **Put every value between single quotes**, or backups and updates stop working:

```
EMAIL_FROM='NCLEX Trainer <no-reply@example.com>'
```

## If the site is down

1. Wait a few minutes: it may be updating or restarting after a security update.
2. In Lightsail, check `nclex-production` shows **Running**. If you can't connect to it, restart it from the server's page (**Reboot**).
3. Connect and run `sudo nclex status`. A service that is not `healthy` is the place to look: `sudo nclex logs backend` (or `caddy`, `frontend`, `postgres`, `speech`).
4. Check `sudo nclex update-log`.
5. Certificate or "can't reach this site" errors: check the DNS record still shows the static IP and **DNS only**, and that `terraform plan` shows no changes (the firewall is as it should be).
6. Only Claude features failing: check the key and your credit at [console.anthropic.com](https://console.anthropic.com).
7. Try `sudo nclex stop` then `sudo nclex start`.

Read logs yourself rather than pasting them into a chat: they include visitors' IP addresses.

## Stopping and deleting everything

To take the app offline for a while: `sudo nclex stop`, and `sudo nclex start` to bring it back. No backups or updates run meanwhile. **You are still charged**, and [stopping the server in Lightsail does not stop the charges either](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-frequently-asked-questions-faq-billing-and-account-management.html).

To delete everything and stop paying:

1. If you want to keep the data: `sudo nclex backup`, then download that file from the bucket's **Objects** tab (Lightsail console, **Storage**).
2. Terraform protects the server and the backups. In `infra\envs\production\main.tf`, change both `prevent_destroy = true` to `false`, and under `aws_lightsail_bucket` add the line `force_delete = true` (this deletes every backup).
3. In `infra\envs\production`:

   ```powershell
   aws sso login --profile your-profile
   terraform apply
   terraform destroy
   ```

   `terraform apply` only records `force_delete`. Read each plan before typing `yes`: everything in it should be named `nclex`.
4. Delete any snapshots you made in the Lightsail console, and the `A` record in Cloudflare.
5. The state bucket costs almost nothing. To delete it too: in the S3 console, **Empty** `nclex-tfstate-...`; in `infra\bootstrap\main.tf` change `prevent_destroy` to `false`; then `terraform destroy` there.
6. Undo the edits (`git checkout .` in the `infra` folder), and check next month's bill.

## For developers

- `infra/bootstrap` and `infra/envs/production` are the Terraform. Their tests need no AWS account: `terraform init -backend=false`, then `terraform test`, in each. GitHub Actions does not run them.
- `compose.yml` and `Caddyfile` run the server. Only Caddy publishes ports. nginx takes a visitor's address from Caddy alone (`TRUSTED_PROXIES`).
- `.github/workflows/publish.yml` pushes `ghcr.io/dimitriderose/nclex-{backend,frontend,speech}:<commit>` and moves `nclex-backend:current` last. `update.sh` reads the commit from that image, and takes the scripts, compose file and book list from the same commit.
- The textbooks are not in the images. The server keeps them in `/var/lib/nclex/books`, downloads each only once, which uses the repository owner's Git LFS bandwidth (about 1 GB for all of them).
- Logs go to the systemd journal and are kept for 90 days, which the privacy policy states.
- The scripts can be tried elsewhere by setting `NCLEX_ENV`, `NCLEX_HOME`, `NCLEX_DATA`, `NCLEX_PROJECT`, `REPO_URL` and `BOOKS_BASE_URL`, with `IMAGE_PREFIX`, `SUBNET_PREFIX` and `LOG_DRIVER=json-file` in the settings file.
