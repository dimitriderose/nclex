# Running NCLEX Trainer on Amazon Web Services

This sets the app up on one Amazon Lightsail server with your own domain. You only need a web browser, plus your own computer if you are moving your data from it. Allow about an hour, plus waiting.

**Keep secrets out of chat and GitHub.** Your Claude API key, your AWS password and database dumps go only where this guide says. Don't paste them into a chat, an issue, a pull request or a file in the repository.

## What you get and what it costs

| What | About per month (US dollars) |
|---|---|
| Server: Linux, 4 GB memory, 2 vCPUs, 80 GB disk, with a public IPv4 address | $24 |
| Backup bucket: 5 GB | $1 |
| Static IP, while attached to the server | free |

Prices are from AWS's [pricing page](https://aws.amazon.com/lightsail/pricing/) in January 2027; check it. Claude use is billed separately by Anthropic, and your domain by its registrar.

The server looks for a new version every 5 minutes, backs up the database every night, and installs Ubuntu's security updates by itself (restarting at about 09:30 UTC when one needs it).

## Before you start

- This folder is merged into `main` on GitHub, and under the repository's **Actions** tab the **Publish** run for it has a green tick. It runs after **Tests** passes on `main`.
- You have your domain in Cloudflare.
- You have a Claude API key from [console.anthropic.com](https://console.anthropic.com).

### Make the three images public (once)

The server downloads the app without signing in to GitHub. GitHub makes a new package **private** even when the repository is public ([GitHub's explanation](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility)), so after the first **Publish** run, do this for each of `nclex-backend`, `nclex-frontend` and `nclex-speech`:

1. Open your GitHub profile, choose the **Packages** tab, and click the package's name.
2. On the right, click **Package settings**.
3. At the bottom, under **Danger Zone**, click **Change visibility**.
4. Choose **Public**, type the package name to confirm, and click **I understand the consequences, change package visibility**.

A public package cannot be made private again. The images hold only what is already public in the repository, and none of your keys.

## 1. Create the AWS account

1. Open [the AWS sign-up page](https://signin.aws.amazon.com/signup?request_type=register). Enter your email address and an account name, and choose **Verify email address**.
2. Enter the code from the email, then set a strong password.
3. **When asked for an account plan, choose the paid plan.** An account on the free plan [closes by itself](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html) after six months or when its credits run out, and the app and its data go with it. If you already chose free, use **Upgrade plan** in the AWS console.
4. Enter your contact and payment details, confirm your phone number, choose the free basic support plan, and choose **Complete sign up**.
5. Turn on two-step sign-in (MFA) for the account: click your account name at the top right, then **Security credentials**, then **Assign MFA device**. (I could not check these three button names against AWS's documentation.)

## 2. Set a billing alert at $30

1. Open [Billing and Cost Management](https://console.aws.amazon.com/cost-management/) and choose **Budgets** on the left.
2. Choose **Create budget**, then **Use a template (simplified)**, then **Monthly cost budget**.
3. Enter `30` as the amount and your email address, and choose **Create budget**.

You are emailed if the month's cost passes, or looks likely to pass, $30. It is a warning only: nothing is stopped.

## 3. Create the server

1. Open the [Lightsail console](https://lightsail.aws.amazon.com/) and choose **Create instance**.
2. Choose the Region nearest your students with **Change AWS Region and Availability Zone**. Remember it: the bucket must be in the same one.
3. Choose the **Linux/Unix** platform, then **OS Only**, then **Ubuntu 24.04 LTS**.
4. Choose dual-stack networking and the **$24 plan with 4 GB memory, 2 vCPUs and 80 GB SSD**.
5. Name it `nclex` and choose **Create instance**.

(AWS's documentation does not spell out the labels for Ubuntu's version or the plans, so expect small differences.)

## 4. Give it a static IP

Without one, the address changes if the server is stopped and started.

1. In the Lightsail console choose **Networking** on the left, then **Create static IP**.
2. Choose the same Region, attach it to `nclex`, give it a name and choose **Create**.
3. **Write down the address.**

## 5. Open the firewall

Click the server's name, then the **Networking** tab, and look at **IPv4 Firewall**.

1. **HTTP** (port 80) should be there, open to everyone. If not, use **Add rule**.
2. Use **Add rule** to add **HTTPS** (port 443), open to everyone.
3. Optional, for faster connections: **Add rule**, **Custom**, **UDP**, port `443`.
4. Edit the **SSH** rule (port 22): choose **Restrict to IP address** and tick **Allow Lightsail browser SSH/RDP**, without adding any address. Then only the terminal inside the Lightsail console can reach it. If the console insists on an address, enter your own home address.
5. Under **IPv6 Firewall**, delete the **SSH** rule. (I could not check the delete button's name.)

## 6. Create the backup bucket

1. In the Lightsail console choose **Storage** on the left, then **Create bucket**.
2. Choose **Change AWS Region** if needed, to match the server.
3. Choose the 5 GB plan and enter a name. Names are shared by all AWS customers, so use something like `nclex-backups-` followed by a few random letters. Choose **Create bucket**.
4. Open the bucket, choose the **Permissions** tab, and under **Resource access** choose **Attach instance**. Pick `nclex` and choose **Attach**.

Leave the bucket's objects private and versioning off. Attaching is what lets the server write to it without any keys.

## 7. Point your domain at the server

In the [Cloudflare dashboard](https://dash.cloudflare.com/), choose your domain, then **DNS** > **Records**.

1. Delete any existing `A`, `AAAA` or `CNAME` record for the name you are using.
2. Choose **Add record**. **Type**: `A`. **Name**: `@` (the domain itself). **IPv4 address**: the static IP. **Proxy status**: **DNS only** (a grey cloud). Choose **Save**.

**Don't turn the proxy on (orange cloud).** Through Cloudflare's proxy every student would appear to come from Cloudflare's addresses, so sign-in limits would be shared and the activity log would be wrong. Cloudflare would also read all the traffic, which the privacy policy does not say, and it cuts off requests that take longer than some of Claude's.

Don't add an `AAAA` record: over IPv6 the server cannot see a visitor's real address.

## 8. Run the setup

On the server's page in Lightsail, choose **Connect using SSH**. A terminal opens in your browser. Paste this one line and press Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/dimitriderose/nclex/main/deploy/aws/setup.sh -o setup.sh && sudo bash setup.sh
```

It asks three things:

- **Your domain**, such as `example.org`, without `https://`.
- **The bucket's name** from step 6.
- **Your Claude API key.** Nothing shows as you paste it. That is on purpose.

It makes the database password and sign-in secret itself, and keeps everything in `/etc/nclex/nclex.env`, which only the server's administrator can read. The first run takes 10 to 20 minutes. It ends with **Done**.

If it stops with an error, fix what it names and run `sudo bash setup.sh` again. It is safe to repeat and keeps your existing secrets.

## 9. Check it

1. Open `https://` followed by your domain. The first certificate can take a minute or two after the DNS record is set.
2. **Create your account straight away**: on a new, empty app the first account needs no approval.
3. In the server's terminal, make yourself the administrator (skip this if you are about to move your data, which brings your account with it):

   ```bash
   sudo nclex admin you@example.com
   ```

4. Sign in again. Under **Admin** > **Content**, refresh the sources (about 10 minutes).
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

A restore asks first, backs up the current data, and stops the app for a minute or two. If the app does not start on the restored data, the current data is put back.

Restoring an old backup also brings back accounts that were deleted after it was made. Delete those again.

**If the server is lost**, do steps 3 to 8 again with the same bucket (attach it to the new server, and move the static IP and DNS record), then run `sudo nclex restore` and choose the newest backup from before the loss. Do it within a few days, while nightly backups of the empty app are few.

Once a month, check that `sudo nclex restore` shows a backup from last night.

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

To change the Claude key or domain: `sudo nano /etc/nclex/nclex.env`, change the value between the quotes, save with Ctrl+O, Enter, Ctrl+X, then `sudo nclex update`. For a new domain, change the DNS record first; existing passkeys stop working.

## If the site is down

1. Wait a few minutes: it may be updating or restarting after a security update.
2. In Lightsail, check the server shows **Running**. If you can't connect to it, restart it from the server's page (**Reboot**).
3. Connect and run `sudo nclex status`. A service that is not `healthy` is the place to look: `sudo nclex logs backend` (or `caddy`, `frontend`, `postgres`, `speech`).
4. Check `sudo nclex update-log`.
5. Certificate or "can't reach this site" errors: check the DNS record still shows the static IP and **DNS only**, and that ports 80 and 443 are open.
6. Only Claude features failing: check the key and your credit at [console.anthropic.com](https://console.anthropic.com).
7. Try `sudo nclex stop` then `sudo nclex start`.

Read logs yourself rather than pasting them into a chat: they include visitors' IP addresses.

## Stopping and deleting everything

To take the app offline for a while: `sudo nclex stop`, and `sudo nclex start` to bring it back. No backups or updates run meanwhile. **You are still charged**, and [stopping the server in Lightsail does not stop the charges either](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-frequently-asked-questions-faq-billing-and-account-management.html).

To delete everything and stop paying:

1. If you want to keep the data: `sudo nclex backup`, then download that file from the bucket's **Objects** tab.
2. **Instances**: the ⋮ menu on `nclex`, **Delete**, then confirm.
3. **Networking**: delete the static IP. An unattached one is charged.
4. **Storage**: your bucket, the ⋮ menu, **Delete**, **Delete bucket**, then **Force delete**. This removes every backup.
5. Delete any snapshots you made under **Snapshots**.
6. In Cloudflare, delete the `A` record.
7. Check the bill next month. To close the AWS account too, use **Close account** on its account page. (I could not check that button's name.)

## For developers

- `compose.yml` and `Caddyfile` run the server. Only Caddy publishes ports. nginx takes a visitor's address from Caddy alone (`TRUSTED_PROXIES`).
- `.github/workflows/publish.yml` pushes `ghcr.io/dimitriderose/nclex-{backend,frontend,speech}:<commit>` and moves `nclex-backend:current` last. `update.sh` reads the commit from that image, and takes the scripts, compose file and book list from the same commit.
- The textbooks are not in the images. The server downloads them into `/var/lib/nclex/books`, only when they change, which uses the repository owner's Git LFS bandwidth (about 1 GB for all of them).
- Logs go to the systemd journal and are kept for 90 days, which the privacy policy states.
- The scripts can be tried elsewhere by setting `NCLEX_ENV`, `NCLEX_HOME`, `NCLEX_DATA`, `NCLEX_PROJECT`, `REPO_URL` and `BOOKS_BASE_URL`, with `IMAGE_PREFIX`, `SUBNET_PREFIX` and `LOG_DRIVER=json-file` in the settings file.
