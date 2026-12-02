import Meter from '../../models/Meter';
import Reading from '../../models/Reading';
import Contract from '../../models/Contract';
import { RouteParams, sanitizeString } from '../utils';
import { meterSchema, formatZodError } from '../validation';
import { recalculateUserStats } from '../../lib/recalculationService';
import { parseObjectId } from '../../lib/objectId';

export async function handleMeters({ req, res, userId, url }: RouteParams) {
  if (req.method === 'GET') {
    const id = sanitizeString(url.searchParams.get('id'));
    const query = id ? { _id: { $eq: id } } : {};
    const meters = await Meter.find(query).setOptions({ userId });
    res.end(JSON.stringify(meters));
    return;
  }
  if (req.method === 'POST') {
    const result = meterSchema.safeParse(req.body);
    if (!result.success) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: formatZodError(result.error) }));
      return;
    }
    const meter = await Meter.create({ ...result.data, userId });
    
    // Recalculate stats for the user after creating a meter (mainly for dashboard aggregates)
    await recalculateUserStats(userId);
    
    res.statusCode = 201;
    res.end(JSON.stringify(meter));
    return;
  }
}

export async function handleMeterItem({ req, res, userId, path }: RouteParams) {
  const id = parseObjectId(sanitizeString(path.split('/').pop()));
  if (!id) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Invalid ID' }));
    return;
  }

  if (req.method === 'DELETE') {
    await Promise.all([
      Reading.deleteMany({ meterId: id }).setOptions({ userId }),
      Contract.deleteMany({ meterId: id }).setOptions({ userId }),
      Meter.deleteOne({ _id: id }).setOptions({ userId })
    ]);
    
    // Recalculate stats for the user after deleting a meter
    await recalculateUserStats(userId);
    
    res.end(JSON.stringify({ message: 'Meter and associated data deleted' }));
    return;
  }
  if (req.method === 'PATCH' || req.method === 'PUT') {
    const result = meterSchema.partial().safeParse(req.body);
    if (!result.success) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: formatZodError(result.error) }));
      return;
    }
    const { name, meterNumber, type, unit } = result.data;
    const updates: Record<string, string> = {};
    if (name !== undefined) { updates.name = String(name); }
    if (meterNumber !== undefined) { updates.meterNumber = String(meterNumber); }
    if (type !== undefined) { updates.type = String(type); }
    if (unit !== undefined) { updates.unit = String(unit); }
    const updated = await Meter.findOneAndUpdate({ _id: id }, { $set: updates }, { new: true }).setOptions({ userId });
    
    // Recalculate stats for the user after updating a meter
    await recalculateUserStats(userId);
    
    res.end(JSON.stringify(updated));
    return;
  }
}
