# Setting up BINGIDATA

Use new accounts for BINGIDATA, apart from the school's and the church's: Supabase, GitHub and Cloudflare. Their free plans are enough to start. You also need your DataMart account and a Paystack business account for Ghana.

**Never put a secret key on GitHub or send one in a chat.** The secret keys go in one place only: Cloudflare, in step 4.

## 1. The database (Supabase)

1. Create a new project called `bingidata`. Save the database password somewhere safe.
2. Open **SQL Editor**, paste everything in `database/001_setup.sql` and press **Run**. It must say "Success". Then do the same with `database/002_agent_stores.sql`, and then `database/003_paystack_payouts.sql`.
3. In **Authentication**, open the **Email** sign-in provider and turn off **Confirm email**, because Supabase's own email service does not write to customers.
4. In the project's settings find three things: the project address (URL), the **publishable** key and the **secret** key.

## 2. The code (GitHub)

1. Create a **private** repository called `bingidata` and upload everything inside the app folder.
2. Open `src/config.js`, press the pencil, and paste the Supabase address and the **publishable** key. Not the secret key.

## 3. The website (Cloudflare)

1. Go to **Workers & Pages**, create an application and import the GitHub repository.
2. Name it `bingidata`. Build command: `npm run build`. Deploy command: `npx wrangler deploy`.
3. Cloudflare gives you the app's address, ending in `workers.dev`. In Supabase, under **Authentication**, **URL Configuration**, paste it as the **Site URL**.

## 4. The secret keys (Cloudflare)

Open the `bingidata` app in Cloudflare, then **Settings**, **Variables and Secrets**. Add each of these with the type **Secret**:

| Name | What to paste |
|---|---|
| `SUPABASE_SECRET_KEY` | The secret key from step 1 |
| `DATAMART_API_KEY` | Your key from DataMart's API Keys page |
| `DATAMART_API_SECRET` | DataMart's second secret (see step 5) |
| `DATAMART_REF_PREFIX` | A private word you make up, such as letters and a dash: `qk7-` |
| `PAYSTACK_SECRET_KEY` | Paystack's **test** secret key first, the live one in step 8 |

## 5. Protect your DataMart key

On DataMart's API Keys page, open **API rules** on your key.

- Turn on the **Reference rule** with the same word as `DATAMART_REF_PREFIX`.
- Turn on the **Second secret** and paste it in `DATAMART_API_SECRET`.
- Set a daily spending limit you are comfortable with.
- Leave the **IP allow-list off**. BINGIDATA runs on Cloudflare, which has no fixed IP address, so the list would block your own orders.
- Do not make a new key later without changing it in Cloudflare too: a new key stops the old one.

## 6. Let Paystack and DataMart tell the app when something changes

- Paystack, Settings, API Keys & Webhooks. Webhook URL: `https://YOUR-ADDRESS/api/hook/paystack`
- DataMart, API documentation page, Webhooks. Webhook URL: `https://YOUR-ADDRESS/api/hook/datamart`. Choose all the events. BINGIDATA does not need the webhook secret, because it asks DataMart itself before it believes anything.

The app also looks for itself every minute, so an order is not lost if a message does not arrive.

## 7. Make yourself the administrator

1. Create your own account in the app **before you share the link with anyone**.
2. In Supabase's SQL Editor run this with your email:

   ```sql
   select make_admin('your-email@example.com');
   ```
3. Open the app again. Go to **Products**, press **Read the list now**, choose your percentages and press **Price and put on sale** for each network and for result checkers.
4. Fill in **Settings**: your support number, WhatsApp, and whether buyers pay Paystack's charge.

## 8. Try it, then go live

1. With Paystack's **test** key, add money to your wallet and check that the balance changes. This uses no real money.
2. **Do not buy a bundle with test money unless you mean to**: DataMart has no test mode, so every order spends real money from your DataMart wallet.
3. Put Paystack's **live** key in Cloudflare in place of the test key. Before you open the shop, set every test balance back to 0 on the **Customers** page.
4. Put money in your DataMart wallet and buy one small bundle for your own number. Check it arrives and that the order says Delivered.

## Every day

- **Keep money in your DataMart wallet.** Customers pay you through Paystack, but DataMart takes its price from your DataMart wallet at once. If it is empty, orders wait and go out when you top it up.
- **All orders, Needs you** shows mashup orders to deliver by hand, and any order where DataMart gave no clear answer.
- **Money out** shows agents who asked for a payout, and guests whose order failed. Signed-in customers are refunded to their wallet by themselves.

## Agents, stores and subagents

- **Make someone an agent:** open **Customers**, press the person, and choose **Agent**. A page called **My store** then appears for them. They choose a name, get a link such as `https://YOUR-ADDRESS/s/kofi-data`, and set their own prices.
- **Subagents:** an agent sends an invitation link. Whoever joins gets a store too, and pays the prices that the agent sets. A subagent cannot recruit others.
- **Who earns what:** say a bundle costs you 20.50, the agent price is 22.20, the agent charges a subagent 23.00, and the subagent sells it for 27.00. You keep 1.70, the agent 0.80 and the subagent 4.00. Profit is added when the order is delivered, and taken back if that order is refunded.
- **Paystack's charge comes out of your share.** On a small bundle it can take much of it. In **Settings**, set **Payment charge added** to Paystack's percentage so that the buyer pays it, or leave enough room in your agent prices.
- **Payouts:** store customers pay into your Paystack account, so you owe agents their earnings. An agent asks under **Earnings**. You press **Send with Paystack** under **Money out**, and Paystack sends it to their mobile money. Agents can also move earnings to their wallet and buy with them.
- To close someone's store, open them under **Customers** and set **Buying** to **Stopped**.

## Paying agents with Paystack

- **Your Paystack account must be a Registered Business.** Paystack does not let a Starter Business send money to others. You can upgrade in Paystack.
- **Payouts come from your Paystack balance.** Money that Paystack has already paid to your bank cannot be used. Top up the balance from Paystack's dashboard (free in Ghana). You can also ask Paystack support if they can hold back your settlements. **Money out** shows the balance.
- **Charges and limits:** Paystack charges GH₵ 1 for each payout to mobile money. One payout can be GH₵ 10 to GH₵ 50,000. The app takes the GH₵ 1 from the agent's payout. To pay it yourself, set it to 0 in **Settings**.
- **The confirmation code:** Paystack sends you a code for each payout unless you turn off "Confirm transfers before sending". Keep it on: nobody can then send money out without your phone or email. The app has a box for the code.
- If a payout fails, or the network sends it back, the money returns to the agent's earnings by itself.
- With Paystack's test key, payouts always succeed and no money moves.

## Mashup bundles

DataMart sells mashup on its own website, but its API guide has nothing for it. So you add your mashup bundles and prices yourself, and each order waits for you to buy it on DataMart's website and press **Mark as delivered**. Ask DataMart support (support@datamartgh.shop) whether they will open mashup in the API. If they do, it can be connected.

## Forgotten passwords

"Forgot your password?" needs an email sender. In Supabase, open the **SMTP** settings under **Authentication** and add an email account. Until then that link does not work.

## Tests

`tests/orders.mjs`, `tests/stores.mjs` and `tests/screens.sh` run the app against a pretend DataMart and Paystack. They never touch the real ones.
