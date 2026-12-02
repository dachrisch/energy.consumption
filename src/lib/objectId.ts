import mongoose from 'mongoose';
import { z } from 'zod';

/**
 * The only id shape the API accepts: a 24-character hexadecimal ObjectId.
 * Shared with request validation so path params and bodies use one rule.
 */
export const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid ID format');

/**
 * Turn a request-supplied id into an ObjectId before it reaches Mongoose.
 *
 * Accepts a 24-hex string or an existing ObjectId and returns null for
 * anything else, so object payloads such as `{ $ne: null }` can never be used
 * as query operators. The `ObjectId.isValid` guard plus the constructor call
 * is the shape CodeQL recognises as a NoSQL-injection sanitizer.
 */
export function parseObjectId(value: unknown): mongoose.Types.ObjectId | null {
  if (typeof value === 'string') {
    if (!objectIdSchema.safeParse(value).success) {
      return null;
    }
    if (mongoose.Types.ObjectId.isValid(value)) {
      return new mongoose.Types.ObjectId(value);
    }
    return null;
  }
  if (value instanceof mongoose.Types.ObjectId && mongoose.Types.ObjectId.isValid(value)) {
    return new mongoose.Types.ObjectId(value);
  }
  return null;
}
