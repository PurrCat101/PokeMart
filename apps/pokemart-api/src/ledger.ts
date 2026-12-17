import { createHmac, randomUUID } from 'node:crypto';
import type { PoolConnection, Pool, RowDataPacket } from 'mysql2/promise';

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details: unknown[] = []) {
    super(message);
  }
}

export async function postEntry(db: PoolConnection, user: string, kind: 'PURCHASE'|'CHECKOUT'|'TOP_UP'|'REFUND', ref: string, delta: number) {
  const [rows] = await db.execute<RowDataPacket[]>('SELECT balance,ledger_seq FROM user_wallet WHERE user_id=? FOR UPDATE',[user]);
  if (!rows.length) throw new Error('Wallet missing');
  const {balance,ledger_seq} = rows[0];
  const next = balance + delta;
  if (next < 0) throw new AppError(422,'INSUFFICIENT_FUNDS','Insufficient funds');
  if (!Number.isSafeInteger(next) || next > 2147483647) throw new Error('Wallet balance overflow');
  let seq = Number(ledger_seq);
  const insert = async (type:string, reference:string, change:number, after:number) => {
    const id = randomUUID();
    await db.execute('INSERT INTO wallet_entries (user_id,seq,entry_id,kind,reference_id,delta,balance_after) VALUES (?,?,?,?,?,?,?)',
      [user, ++seq, id, type, reference, change, after]);
    return id;
  };
  if (!seq) await insert('OPENING',user,balance,balance);
  const id = delta ? await insert(kind,ref,delta,next) : null;
  await db.execute('UPDATE user_wallet SET balance=?,ledger_seq=? WHERE user_id=?',[next,seq,user]);
  return id;
}

export async function recordSale(db: PoolConnection, user:string, kind:'PURCHASE'|'CHECKOUT', id:string, total:number, at:Date, discount=0) {
  await db.execute('INSERT INTO sales (source_kind,source_id,user_id,subtotal,purchased_at,discount_total) VALUES (?,?,?,?,?,?)',
    [kind,id,user,total,at,discount]);
  await postEntry(db,user,kind,id,discount-total);
}

const columns = 'entry_id AS entryId,kind,reference_id AS referenceId,delta,balance_after AS balanceAfter,occurred_at AS occurredAt';

export async function transactions(db:Pool, user:string, query:Record<string,unknown>, secret:string, id?:string) {
  if (id) {
    const [rows] = await db.execute<RowDataPacket[]>('SELECT '+columns+' FROM wallet_entries WHERE user_id=? AND entry_id=?',[user,id]);
    if (!rows.length) throw new AppError(404,'WALLET_ENTRY_NOT_FOUND','Transaction not found');
    return rows[0];
  }
  const bad = () => new AppError(400,'VALIDATION_ERROR','Invalid transaction filters or cursor');
  for (const [key,value] of Object.entries(query)) {
    if (!['from','to','limit','kind','cursor'].includes(key) || typeof value !== 'string') throw bad();
  }
  const {from,to,limit='20',kind,cursor} = query as Record<string,string>;
  if (!/^(?:[1-9]\d?|100)$/.test(limit)) throw bad();
  let where='user_id=?';
  const values: (string|Date)[]=[user];
  if (kind !== undefined) {
    if (!['OPENING','TOP_UP','PURCHASE','CHECKOUT','REFUND'].includes(kind)) throw bad();
    where+=' AND kind=?'; values.push(kind);
  }
  for (const value of [from,to]) {
    if (value !== undefined && (!/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value)))) throw bad();
  }
  if (from && to && Date.parse(from)>=Date.parse(to)) throw bad();
  if (from) { where+=' AND occurred_at>=?'; values.push(new Date(from)); }
  if (to) { where+=' AND occurred_at<?'; values.push(new Date(to)); }
  const token = (seq:string) => seq+'.'+createHmac('sha256',secret).update(JSON.stringify(['ledger',user,from,to,kind,seq])).digest('base64url');
  if (cursor !== undefined) {
    const seq = cursor.split('.')[0];
    if (!/^\d+$/.test(seq) || token(seq)!==cursor) throw bad();
    where+=' AND seq<?'; values.push(seq);
  }
  const [rows]=await db.query<RowDataPacket[]>('SELECT seq,'+columns+' FROM wallet_entries WHERE '+where+' ORDER BY seq DESC LIMIT ?', [...values,Number(limit)+1]);
  const page=rows.slice(0,Number(limit));
  return {items:page.map(({seq,...row})=>row),nextCursor:rows.length>page.length?token(String(page.at(-1)!.seq)):null};
}
