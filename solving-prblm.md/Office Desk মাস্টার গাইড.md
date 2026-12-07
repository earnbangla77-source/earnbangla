# Office Desk মাস্টার গাইড

earn-bangla.com · শেষ আপডেট: ৭ ডিসেম্বর ২০২৬

## Office Desk কী

Office Desk হলো বাইরের টিমের জন্য একটা আলাদা পেজ (`earn-bangla.com/office-desk.html`)। একটা টিম = একটা ইমেইল account। worker-দের কোনো login নেই, প্রত্যেকের একটা স্থায়ী ID থাকে।

### ওয়ার্কফ্লো

1. অ্যাডমিন task publish করে এবং টিমকে পেজের লিংক দেয়।
2. টিম লিড ইমেইল → OTP → password দিয়ে account খোলে।
3. টিম লিড Members ট্যাবে প্রতিটা worker-এর জন্য ID বানিয়ে পাঠায়।
4. worker task card-এ ID paste করে Go চাপে।
5. সার্ভার দেখে ID টা ওই টিমের কিনা, তারপর `{user_id}` বসিয়ে লিংক খোলে।
6. কাজ শেষে provider postback পাঠায়, `offer_completions`-এ member ID সহ রো ঢোকে।
7. টিমের Earn ও Profile ট্যাবে আয় দেখায়।
8. টিম Binance বা Litecoin-এ withdraw request দেয়, অ্যাডমিন approve বা reject করে।

## ফাইল, ডাটাবেস ও নিয়ম

স্ট্যাক: Cloudflare Pages + Functions + D1 (`earnbangla-db`)। `git push origin main` দিলে deploy হয়।

| ফাইল | কাজ |
| --- | --- |
| `office-desk.html` | পুরো ফ্রন্টএন্ড (Earn, Members, Profile) |
| `functions/_lib/desk.js` | session, OTP, balance হিসাব, validation |
| `functions/api/desk/signup-request.js`, `signup-verify.js` | account খোলা |
| `functions/api/desk/login.js`, `logout.js`, `me.js` | session |
| `functions/api/desk/forgot-password.js`, `reset-password.js` | password reset |
| `functions/api/desk/members.js` | member তালিকা ও নতুন ID |
| `functions/api/desk/tasks.js`, `task-open.js` | task দেখানো ও লিংক খোলা |
| `functions/api/desk/earnings.js`, `withdraw.js` | আয় ও withdraw |
| `desk-migration.sql` | নতুন টেবিল তৈরি |
| `functions/api/admin/desk-tasks.js` | অ্যাডমিন: task যোগ, edit, pause/resume, delete |
| `functions/api/admin/desk-settings.js` | অ্যাডমিন: coin rate ও minimum withdraw |
| `functions/api/admin/desk-withdrawals.js` | অ্যাডমিন: Desk withdraw request তালিকা |
| `functions/api/admin/desk-withdrawals-update.js` | অ্যাডমিন: approve (`completed`) বা reject (`rejected`) |
| `functions/api/admin/desk-teams.js` | অ্যাডমিন: টিম তালিকা, আয়, balance, `?email=` দিলে member তালিকা |
| `admin.html` | মূল অ্যাডমিন পেজ। এখানে সাইডবারে **Office Desk** ট্যাব যোগ হয়েছে (Tasks, Withdrawals, Teams, Settings) |

ডাটাবেসের নতুন টেবিল: `desk_teams`, `desk_members`, `desk_otps`, `desk_sessions`, `desk_tasks`, `desk_settings`, `desk_withdrawals`। আয় কোথাও জমা থাকে না, `offer_completions` থেকে প্রতিবার হিসাব হয়।

### নিয়ম ও সীমা

| বিষয় | মান |
| --- | --- |
| coin rate (default) | 1000 coins = $1 |
| সর্বনিম্ন withdraw (default) | $1 |
| password | কমপক্ষে ৮ অক্ষর |
| OTP মেয়াদ | ১০ মিনিট, ভুল চেষ্টা সর্বোচ্চ ৫ বার |
| OTP request | প্রতি ইমেইলে ঘণ্টায় ৩টা, সব মিলিয়ে দিনে ৪০টা |
| session | ৩০ দিন, cookie `desk_session` |
| প্রতি টিমে member | সর্বোচ্চ ১০০ |

### যা কখনো বদলাবে না

- member ID স্থায়ী। ID rotate করলে offerwall provider fraud ধরে account ban করতে পারে।
- টিমের ইমেইল সবসময় session থেকে নেওয়া হয়, ব্রাউজার থেকে নয়।
- `login.js`, `me.js` নামের ফাইল `auth/`, `admin/`, `desk/` তিন জায়গায় আছে। একটার ওপর আরেকটা বসাবে না।
- মূল সাইটের `users` ও `sessions` টেবিলে কোনো পরিবর্তন নয়।
- `desk-withdrawals-update.js`-এ coin ফেরত দেওয়ার কোড যোগ করবে না। Desk balance = আয় − (`pending` + `completed` withdraw)। তাই `rejected` হলেই coins নিজে থেকে টিমের balance-এ ফেরে। মূল সাইটের `withdrawals-update.js` এই কাজ আলাদাভাবে `users.coins` বাড়িয়ে করে, ওই কোড Desk-এ কপি করলে coins দুইবার ফেরত যাবে।
- সব `desk-*.js` অ্যাডমিন ফাইলের শুরুতে `requireAdmin` থাকবে। এটা সরাবে না।

## বর্তমান অবস্থা

ধাপ A, B, C-র কোড live branch-এ push হয়েছে (commit `59b9585`, ১৪টা ফাইল)। ধাপ D-র ৬টা ফাইল বসানো হয়েছে, push নিশ্চিত হলে ওপরের তালিকায় টিক দাও। সাইটে কোনো ধাপের টেস্টই এখনো নিশ্চিত হয়নি।

- [x] ফাইলগুলো সঠিক ফোল্ডারে বসানো
- [x] `wrangler pages functions build` সফল
- [x] `offer_completions`-এ `REFERENCES users(id)` নেই, তাই টেবিল বদলানো লাগেনি
- [x] `desk-migration.sql`-এ `attempts` কলাম আছে
- [x] migration চালানো (১৪টা query)
- [x] `git push origin main`
- [x] ধাপ D-র কোড লেখা: ৫টা API ফাইল + `admin.html`-এ Office Desk ট্যাব (৭ ডিসেম্বর ২০২৬)
- [x] ৬টা ফাইল সঠিক ফোল্ডারে বসানো (VS Code Source Control-এ `admin.html` = M, ৫টা `desk-*.js` = U দেখা গেছে)
- [ ] commit (`add office desk admin panel`) ও `git push origin main` সম্পন্ন কিনা নিশ্চিত করা
- [ ] Cloudflare Deployments-এ Success দেখা
- [ ] অ্যাডমিন প্যানেলের Office Desk ট্যাব খুলে টেস্ট task যোগ করা
- [ ] live ডাটাবেসের `desk_otps`-এ `attempts` কলাম যাচাই
- [ ] টেস্ট task যোগ করা
- [ ] signup, member যোগ ও task খোলা টেস্ট
- [ ] `.wrangler\fnbuild` ফোল্ডার মুছে ফেলা

## ধাপ D: অ্যাডমিন প্যানেল (কোড তৈরি, টেস্ট বাকি)

স্পেকের ধাপ A, B, C, D-র ফাইল বসানো হয়েছে। E, F বাকি।

অ্যাডমিন লগইনের পর `admin.html`-এর সাইডবারে **Office Desk** ট্যাব। ভেতরে চারটা অংশ:

| অংশ | কাজ |
| --- | --- |
| Tasks | task যোগ, edit, Pause/Resume, Delete। লিংকে `https://` ও `{user_id}` না থাকলে সেভ হয় না |
| Withdrawals | request তালিকা (Pending, Approved, Rejected, All), team email বা address দিয়ে search, Approve ও Reject। address-এ চাপলে copy হয় |
| Teams | টিমের member সংখ্যা, net আয়, withdrawn, balance। টিমের সারিতে চাপলে member ID ও প্রতিজনের আয় দেখায় |
| Settings | `coins_per_usd` ও `min_withdraw_usd` বদলানো |

### API তালিকা (সবই অ্যাডমিন লগইন লাগে, না থাকলে 401)

| ঠিকানা | পদ্ধতি | কাজ |
| --- | --- | --- |
| `/api/admin/desk-tasks` | GET | সব task (active ও paused) |
| `/api/admin/desk-tasks` | POST | `action` = `save` (id থাকলে edit, না থাকলে নতুন), `status`, `delete` |
| `/api/admin/desk-settings` | GET, POST | rate ও minimum পড়া, বদলানো (rate: ১ থেকে ১,০০০,০০০ পূর্ণসংখ্যা, minimum: $0.01 থেকে $10,000) |
| `/api/admin/desk-withdrawals` | GET | `?status=pending/completed/rejected/all&search=` |
| `/api/admin/desk-withdrawals-update` | POST | `{id, status}`, status শুধু `completed` বা `rejected`। শুধু `pending` থেকে বদলায়, আবার খোলা যায় না |
| `/api/admin/desk-teams` | GET | টিম তালিকা, অথবা `?email=` দিলে ওই টিমের member |

### অ্যাডমিন প্যানেল নিয়ে মনে রাখার বিষয়

- Approve মানে "টাকা আসলে পাঠানো হয়েছে"। আগে Binance বা Litecoin-এ পাঠাও, তারপর Approve চাপো।
- Reject করলে coins টিমের balance-এ আপনা-আপনি ফেরে (ওপরের "যা কখনো বদলাবে না" দেখো)।
- অ্যাডমিন প্যানেলের পুরনো Confirm modal Desk-এও ব্যবহার হয়, কিন্তু Desk-এর বাটন `/api/admin/desk-withdrawals-update`-এ যায়। মূল সাইটের Payments ট্যাব আগের মতোই `/api/admin/withdrawals-update` ব্যবহার করে।
- ফিচার ঠিকমতো চলছে কিনা একবার টেস্ট task যোগ করে, তারপর Pause ও Delete করে দেখো।

## বাকি কাজ

### ধাপ E ও F বাকি, সাথে নিচের ছোট কাজ।

### ধাপ E: postback

এটা না হলে টিমের আয় না-ও দেখাতে পারে। যেসব postback ফাইল `users` টেবিলে ID না পেলে `User not found` দেয়, সেগুলোকে `desk_members.id`-ও গ্রহণ করতে হবে।

- `functions/api/offers/`-এর প্রতিটা `*-postback.js` আলাদা করে দেখতে হবে।
- signature চেক, duplicate চেক ও response string (`ok`, `OK`, `DUP`) অপরিবর্তিত থাকবে।
- reversal যাচাই করতে হবে। বর্তমান হিসাব ধরে নেয় provider নতুন `reversed` রো যোগ করে। পুরনো রো-টাই `reversed` করলে coins দুইবার কাটা যাবে।

### ধাপ F: টেস্ট চেকলিস্ট

- [ ] signup, login, forgot password
- [ ] অন্য টিমের ID দিলে reject হয়
- [ ] সঠিক postback-এ আয় দেখায়, duplicate-এ দুইবার যোগ হয় না
- [ ] reversal-এ আয় কমে
- [ ] minimum-এর কম বা balance-এর বেশি withdraw reject হয়
- [ ] টিম A কখনো টিম B-র তথ্য দেখে না
- [ ] মূল সাইটের login ও offerwall আগের মতো চলে

### ছোট কাজ

- `office-desk.html`-এর `:root` রং `earn.html`-এর সাথে মেলানো (ফাইলে TODO আছে)
- `login.js`-এ বারবার ভুল password দেওয়ার কোনো সীমা নেই, rate limit যোগ করা
- **জরুরি:** মূল সাইটের `functions/api/admin/withdrawals.js` ও `withdrawals-update.js`-এ এখনো `TODO: admin-only auth check` আছে, `requireAdmin` নেই। মানে কেউ সরাসরি API ডাকলে withdraw দেখতে বা approve ও reject করতে পারবে। দুই ফাইলে `import { requireAdmin } from "../../_lib/admin-auth.js";` যোগ করে প্রতিটা handler-এর শুরুতে `const denied = await requireAdmin(context); if (denied) return denied;` বসাও। (এই কাজ এখনো করা হয়নি)
- টেস্ট শেষে অ্যাডমিন প্যানেল থেকে টেস্ট task মুছে ফেলা
- টিমকে লিংক দেওয়ার আগে টেস্ট task মুছে ফেলা

## দরকারি কমান্ড

সব কমান্ড PowerShell-এ, প্রজেক্ট ফোল্ডার থেকে চালাতে হবে।

### Deploy

```powershell
git add functions/_lib/desk.js functions/api/desk office-desk.html
git commit -m "update office desk"
git push origin main
```

নতুন অ্যাডমিন বা postback ফাইল হলে `git add`-এ সেগুলোর নামও দিতে হবে।

ধাপ D-র জন্য ব্যবহৃত commit (VS Code Source Control থেকেও হয়):

```powershell
git add functions/api/admin/desk-*.js admin.html
git commit -m "add office desk admin panel"
git push origin main
```

Push-এর পর Cloudflare Pages → Deployments-এ **Success** দেখে তারপর টেস্ট করো।

### টেবিল যাচাই

```powershell
npx wrangler d1 execute earnbangla-db --remote --command="SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'desk%';"
npx wrangler d1 execute earnbangla-db --remote --command="SELECT COUNT(attempts) FROM desk_otps;"
```

### Task যোগ, বন্ধ ও মোছা (এখন অ্যাডমিন প্যানেলের Tasks ট্যাব থেকে হয়, নিচের কমান্ড শুধু বিকল্প)

লিংক `https://` দিয়ে শুরু হতে হবে এবং `{user_id}` থাকতে হবে।

```powershell
npx wrangler d1 execute earnbangla-db --remote --command="INSERT INTO desk_tasks (id,title,description,link_template,reward_coins,status,sort_order,created_at) VALUES ('test1','Test Task','Testing only','https://example.com/?uid={user_id}',100,'active',0,unixepoch()*1000);"
npx wrangler d1 execute earnbangla-db --remote --command="UPDATE desk_tasks SET status='paused' WHERE id='test1';"
npx wrangler d1 execute earnbangla-db --remote --command="DELETE FROM desk_tasks WHERE id='test1';"
```

### Withdraw দেখা ও approve (এখন অ্যাডমিন প্যানেলের Withdrawals ট্যাব থেকে হয়, নিচের কমান্ড শুধু বিকল্প)

`WITHDRAW_ID`-এর জায়গায় আসল id বসাও। reject করতে `completed`-এর বদলে `rejected` লেখো।

```powershell
npx wrangler d1 execute earnbangla-db --remote --command="SELECT id,team_email,method,address,amount_usd FROM desk_withdrawals WHERE status='pending';"
npx wrangler d1 execute earnbangla-db --remote --command="UPDATE desk_withdrawals SET status='completed', updated_at=unixepoch()*1000 WHERE id='WITHDRAW_ID' AND status='pending';"
```

### Rate বদলানো (এখন অ্যাডমিন প্যানেলের Settings ট্যাব থেকেও হয়)

Rate বদলালে আগের balance-এর ডলার মূল্যও বদলে যায়।

```powershell
npx wrangler d1 execute earnbangla-db --remote --command="UPDATE desk_settings SET value='1000' WHERE key='coins_per_usd';"
```

### Live log দেখা

```powershell
npx wrangler pages deployment tail --project-name=earnbangla
```

## সমস্যা সমাধান

কারণ বোঝা না গেলে আগে live log চালু রেখে সমস্যাটা আবার ঘটাও।

| সমস্যা | সম্ভাব্য কারণ | কী করবে |
| --- | --- | --- |
| পেজ 404 | deploy শেষ হয়নি বা ফাইল push হয়নি | Cloudflare Deployments-এ Success দেখো |
| `Something went wrong` | সার্ভার exception, যেমন টেবিল বা কলাম নেই | live log ও টেবিল যাচাই |
| `no such column: attempts` | পুরনো `desk_otps` টেবিল | `ALTER TABLE desk_otps ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;` |
| OTP আসে না | spam, আগে থেকেই account আছে, বা email service সমস্যা | spam দেখো, তারপর log-এ `desk otp email failed` খোঁজো |
| `Too many code requests` | ঘণ্টার সীমা শেষ | ১ ঘণ্টা অপেক্ষা |
| `Service is busy` | দিনের ৪০টা OTP শেষ | পরে চেষ্টা, দরকার হলে `desk.js`-এ সীমা বাড়ানো |
| সঠিক password-এও login হয় না | `auth.js`-এর সাথে hash পদ্ধতির অমিল | `auth.js` সহ সাহায্য চাও |
| task তালিকা খালি | কোনো `active` task নেই | task যোগ করো |
| `This ID is not in your team` | ভুল ID বা অন্য টিমের ID | Members থেকে আবার copy করো |
| `This task link is not set up correctly` | লিংকে `https://` বা `{user_id}` নেই | task-এর লিংক ঠিক করো |
| postback আসে কিন্তু আয় দেখায় না | ধাপ E বাকি, বা signature ভুল | ওই provider-এর postback ফাইল ও log দেখো |
| balance অস্বাভাবিক কম বা ঋণাত্মক | reversal দুইবার কাটছে | ওই টিমের `offer_completions` রো যাচাই |
| অ্যাডমিন প্যানেলে Office Desk ট্যাব নেই | নতুন `admin.html` deploy হয়নি বা ব্রাউজার পুরনো ফাইল দেখাচ্ছে | Deployments-এ Success দেখো, তারপর Ctrl+F5 |
| Office Desk-এ "Unauthorized" বা তালিকা লোড হয় না | অ্যাডমিন সেশন শেষ (২৪ ঘণ্টা) বা `desk-*.js` ফাইল ভুল ফোল্ডারে | আবার লগইন করো, ফাইল `functions/api/admin/`-এ আছে কিনা দেখো |
| task সেভে "Link must start with https://..." | লিংকে `https://` বা `{user_id}` নেই | লিংক ঠিক করো |
| Approve বা Reject-এ "already updated" | অন্য কেউ আগে বদলে ফেলেছে বা পেজ পুরনো | Refresh দিয়ে আবার দেখো |
| Teams ট্যাবে আয় ০ দেখায় | ধাপ E বাকি বা আসলেই postback আসেনি | ধাপ E ও live log দেখো |

## সাহায্য চাইলে কী দেবে

নতুন chat-এ AI-কে এই গাইড, স্পেকের PDF আর নিচের জিনিসগুলো দাও।

| কাজ | যা লাগবে |
| --- | --- |
| যেকোনো error | স্ক্রিনশট, কী করার সময় হলো, live log |
| login বা OTP সমস্যা | `_lib/auth.js`, `_lib/email.js`, `_lib/desk.js` |
| অ্যাডমিন প্যানেল (D) নিয়ে সমস্যা | `admin.html`, `_lib/admin-auth.js`, `_lib/desk.js`, `admin/desk-*.js` ও live log |
| postback (E) | সব `*-postback.js`, offerwall মাস্টার গাইড, provider-এর docs |
| রং মেলানো | `earn.html` |

AI-কে বলবে: পুরনো কোড অনুমান করবে না, ফাইল না থাকলে চেয়ে নেবে, প্রতি ধাপের পর থামবে।

## নিরাপত্তা

- secret key, password বা API key কোনো গাইডে, chat-এ বা স্ক্রিনশটে দেবে না।
- offerwall মাস্টার গাইডে PaidBucksy ও RadiantWall-এর Secret Key লেখা আছে। মুছে ফেলো, আর ফাইলটা কোথাও share বা push হয়ে থাকলে key বদলাও।
- মূল সাইটের `withdrawals.js` ও `withdrawals-update.js`-এ admin auth এখনো যোগ হয়নি (ওপরের "ছোট কাজ" দেখো)। এটা যত দ্রুত সম্ভব ঠিক করো।
- সাইটের মেইন ফোল্ডারে রাখা ফাইল push করলে সবাই দেখতে পারার ঝুঁকি আছে। গাইড বা নোট সেখানে রাখবে না।

## কাজের ইতিহাস

| তারিখ | কী হয়েছে |
| --- | --- |
| আগে | ধাপ A, B, C: migration চালানো (১৪টা query), commit `59b9585` (১৪টা ফাইল) push |
| ৭ ডিসেম্বর ২০২৬ | ধাপ D লেখা: `desk-tasks.js`, `desk-settings.js`, `desk-withdrawals.js`, `desk-withdrawals-update.js`, `desk-teams.js` নতুন, `admin.html` পরিবর্তিত। commit message: `add office desk admin panel` (৬টা ফাইল)। push ও Deployment Success নিশ্চিত হলে এখানে লিখে রাখো |

### এখনো অমীমাংসিত

- টার্মিনালে wrangler চালানোর সময় একবার লাল `[ERROR]` দেখা গিয়েছিল (লেখা কাটা থাকায় কারণ জানা যায়নি)। আবার হলে পুরো error কপি করে সাহায্য চাও।
- পরবর্তী ধাপ: E (postback), তারপর F (টেস্ট চেকলিস্ট)।

