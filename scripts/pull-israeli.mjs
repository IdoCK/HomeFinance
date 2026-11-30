// Optional helper. No credentials or provider payloads are logged.
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
let input = '';
for await (const line of createInterface({ input: process.stdin })) input += line;
try {
  const config = JSON.parse(input);
  const require = createRequire(import.meta.url);
  const { createScraper } = require('israeli-bank-scrapers');
  const originalLog = console.log;
  console.log = () => {};
  const scraper = createScraper({ companyId: config.company,
    startDate: new Date(config.start_date || new Date(Date.now() - 90 * 86400000)),
    combineInstallments: false, showBrowser: false });
  const response = await scraper.scrape(config.credentials);
  console.log = originalLog;
  if (!response.success) {
    process.stdout.write(JSON.stringify({success:false,code:response.errorType || 'LOGIN_REQUIRED'}));
  } else {
    const transactions = [];
    for (const account of response.accounts || []) {
      for (const t of account.txns || []) {
        transactions.push({ external_id:String(t.identifier || [t.date,t.description,t.chargedAmount,t.installments?.number].join('|')),
          account_key:account.accountNumber,date:String(t.date).slice(0,10),description:t.description,
          amount:t.chargedAmount,currency:t.chargedCurrency || t.originalCurrency || '',
          category:'Uncategorized',source:['isracard','visaCal','max'].includes(config.company)?'credit_card':'bank',
          included:true,state:t.status === 'pending'?'pending':'posted' });
      }
    }
    process.stdout.write(JSON.stringify({success:true,result:{transactions,balances:[],modified:[],removed:[],data_as_of:null,
      message:'Downloaded statement rows for review. Check balances manually when the issuer does not provide them.'}}));
  }
} catch {
  process.stdout.write(JSON.stringify({success:false,code:'HELPER_SETUP_REQUIRED'}));
}
