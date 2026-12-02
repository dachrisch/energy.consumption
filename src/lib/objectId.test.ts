import { describe, it, expect } from 'vitest';
import mongoose from 'mongoose';
import { parseObjectId } from './objectId';

describe('parseObjectId', () => {
  it('accepts a 24-character hex string and returns an ObjectId', () => {
    const hex = '64b7f0c2a1d3e4f5a6b7c8d9';
    const parsed = parseObjectId(hex);

    expect(parsed).toBeInstanceOf(mongoose.Types.ObjectId);
    expect(parsed?.toHexString()).toBe(hex);
  });

  it('accepts an existing ObjectId', () => {
    const id = new mongoose.Types.ObjectId();

    expect(parseObjectId(id)?.equals(id)).toBe(true);
  });

  it('rejects an invalid string', () => {
    expect(parseObjectId('not-an-object-id')).toBeNull();
    expect(parseObjectId('64b7f0c2a1d3e4f5a6b7c8d')).toBeNull();
  });

  it('rejects an object payload carrying query operators', () => {
    expect(parseObjectId({ $ne: null })).toBeNull();
    expect(parseObjectId({ $gt: '' })).toBeNull();
  });

  it('rejects non-string, non-ObjectId values', () => {
    expect(parseObjectId(null)).toBeNull();
    expect(parseObjectId(undefined)).toBeNull();
    expect(parseObjectId(42)).toBeNull();
  });
});
