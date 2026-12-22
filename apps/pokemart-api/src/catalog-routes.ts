import { Express } from 'express';
import { AppError } from './ledger.js';
import { positiveInt } from './checkout-contract.js';
import { Row, pool } from './db.js';
import { pageParams, userId } from './http-support.js';
import { authenticate } from './auth/index.js';
function pokemonId(value: string): number {
  if (!/^[1-9]\d*$/.test(value))
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
      { field: 'id', message: 'must be a positive integer' },
    ]);
  return Number(value);
}
function asPokemon(row: Row) {
  return {
    id: row.id,
    name: row.name,
    types: typeof row.types === 'string' ? JSON.parse(row.types) : row.types,
    spriteUrl: row.spriteUrl,
    price: row.price,
    stock: row.stock,
  };
}
export function registerCatalogRoutes(app: Express) {
  app.get('/pokemart/v1/catalog/pokemon', async (req, res, next) => {
    try {
      const { limit, offset } = pageParams(req, ['q', 'type', 'inStock']);
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const type = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : '';
      const inStock = req.query.inStock === 'true';
      if (
        q.length > 80 ||
        type.length > 32 ||
        (req.query.inStock !== undefined && req.query.inStock !== 'true' && req.query.inStock !== 'false')
      )
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
          { field: 'catalog filters', message: 'are invalid' },
        ]);
      const conditions = ['l.active=TRUE'];
      const values: unknown[] = [];
      if (q) {
        conditions.push('(LOWER(r.name) LIKE ? OR CAST(r.source_id AS CHAR) LIKE ?)');
        values.push(`%${q}%`, `%${q}%`);
      }
      if (type) {
        conditions.push('JSON_CONTAINS(r.types, JSON_QUOTE(?))');
        values.push(type);
      }
      if (inStock) conditions.push('l.stock > 0');
      const where = conditions.join(' AND ');
      const [countRows] = await pool.query(
        `SELECT COUNT(*) AS count FROM listings l JOIN pokemon_reference r ON r.source_id=l.pokemon_source_id WHERE ${where}`,
        values,
      );
      const [rows] = await pool.query(
        `SELECT r.source_id AS id, r.name, r.types, r.sprite_url AS spriteUrl, l.price, l.stock FROM listings l JOIN pokemon_reference r ON r.source_id=l.pokemon_source_id WHERE ${where} ORDER BY r.source_id ASC LIMIT ? OFFSET ?`,
        [...values, limit, offset],
      );
      res.json({
        count: Number((countRows as Row[])[0].count),
        limit,
        offset,
        results: (rows as Row[]).map(asPokemon),
      });
    } catch (error) {
      next(error);
    }
  });
  app.get('/pokemart/v1/catalog/pokemon/:id', async (req, res, next) => {
    try {
      const id = pokemonId(req.params.id);
      const [rows] = await pool.query(
        `SELECT r.source_id AS id, r.name, r.types, r.sprite_url AS spriteUrl, l.price, l.stock,l.required_kyc_level AS requiredKycLevel FROM listings l JOIN pokemon_reference r ON r.source_id=l.pokemon_source_id WHERE l.active=TRUE AND r.source_id=?`,
        [id],
      );
      if (!(rows as Row[]).length) throw new AppError(404, 'POKEMON_NOT_FOUND', 'Pokémon not found');
      const row = (rows as Row[])[0];
      res.json({ ...asPokemon(row), requiredKycLevel: row.requiredKycLevel });
    } catch (error) {
      next(error);
    }
  });
  app.get('/pokemart/v1/catalog/items/:id', async (req, res) => {
    const id = positiveInt(/^[1-9]\d*$/.test(req.params.id) ? Number(req.params.id) : 0, 'id');
    const [items] = await pool.query(
      'SELECT r.source_id AS id,r.name,r.category,r.sprite_url AS spriteUrl,l.price,l.stock,l.required_kyc_level AS requiredKycLevel FROM listings l JOIN item_reference r ON r.source_id=l.item_source_id WHERE l.active=TRUE AND r.source_id=?',
      [id],
    );
    const item = (items as Row[])[0];
    if (!item) throw new AppError(404, 'ITEM_NOT_FOUND', 'Item not found');
    res.json(item);
  });
  app.get('/pokemart/v1/catalog/items', async (req, res, next) => {
    try {
      const { limit, offset } = pageParams(req, ['q', 'category', 'inStock']);
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const category = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
      const inStock = req.query.inStock === 'true';
      if (
        q.length > 80 ||
        category.length > 128 ||
        (req.query.inStock !== undefined && req.query.inStock !== 'true' && req.query.inStock !== 'false')
      )
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
          { field: 'catalog filters', message: 'are invalid' },
        ]);
      const conditions = ['l.active=TRUE'];
      const values: unknown[] = [];
      if (q) {
        conditions.push('(LOWER(r.name) LIKE ? OR CAST(r.source_id AS CHAR) LIKE ?)');
        values.push(`%${q}%`, `%${q}%`);
      }
      if (category) {
        conditions.push('r.category=?');
        values.push(category);
      }
      if (inStock) conditions.push('l.stock > 0');
      const where = conditions.join(' AND ');
      const [countRows] = await pool.query(
        `SELECT COUNT(*) AS count FROM listings l JOIN item_reference r ON r.source_id=l.item_source_id WHERE ${where}`,
        values,
      );
      const [rows] = await pool.query(
        `SELECT r.source_id AS id, r.name, r.category, r.sprite_url AS spriteUrl, l.price, l.stock, l.required_kyc_level AS requiredKycLevel FROM listings l JOIN item_reference r ON r.source_id=l.item_source_id WHERE ${where} ORDER BY r.source_id LIMIT ? OFFSET ?`,
        [...values, limit, offset],
      );
      res.json({ count: Number((countRows as Row[])[0].count), limit, offset, results: rows });
    } catch (error) {
      next(error);
    }
  });
  app.get('/pokemart/v1/catalog/item-categories', async (_req, res, next) => {
    try {
      const [rows] = await pool.query(
        'SELECT DISTINCT r.category FROM listings l JOIN item_reference r ON r.source_id=l.item_source_id WHERE l.active=TRUE AND r.category IS NOT NULL ORDER BY r.category',
      );
      res.json({ categories: (rows as Row[]).map((row) => row.category) });
    } catch (error) {
      next(error);
    }
  });
  app.get('/pokemart/v1/inventory', authenticate, async (req, res, next) => {
    try {
      const id = userId(res);
      const [rows] = await pool.query(
        `SELECT i.pokemon_source_id AS pokemonId, r.name, i.quantity FROM user_inventory i JOIN pokemon_reference r ON r.source_id=i.pokemon_source_id WHERE i.user_id=? ORDER BY i.pokemon_source_id`,
        [id],
      );
      const results = (rows as Row[]).map((row) => ({ ...row, quantity: Number(row.quantity) }));
      res.json({ count: results.length, results });
    } catch (error) {
      next(error);
    }
  });
  app.get('/pokemart/v1/items/inventory', authenticate, async (req, res, next) => {
    try {
      const [rows] = await pool.query(
        'SELECT i.item_source_id AS itemId, r.name, i.quantity FROM user_inventory i JOIN item_reference r ON r.source_id=i.item_source_id WHERE i.user_id=? ORDER BY i.item_source_id',
        [userId(res)],
      );
      const results = (rows as Row[]).map((row) => ({ ...row, quantity: Number(row.quantity) }));
      res.json({ count: results.length, results });
    } catch (error) {
      next(error);
    }
  });
}
