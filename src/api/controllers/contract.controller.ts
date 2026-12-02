import mongoose from 'mongoose';
import Contract from '../../models/Contract';
import { RouteParams, sanitizeString } from '../utils';
import { contractSchema, contractUpdateSchema, formatZodError } from '../validation';
import { recalculateUserStats } from '../../lib/recalculationService';
import { resolveSupplierIdentity } from '../../lib/supplierService';
import { parseObjectId } from '../../lib/objectId';

interface OverlapParams {
  meterId: mongoose.Types.ObjectId;
  userId: string;
  start: Date;
  end: Date | null;
  excludeId?: mongoose.Types.ObjectId;
}

async function checkContractOverlap(params: OverlapParams): Promise<string | null> {
  const { meterId, userId, start, end, excludeId } = params;
  
  // A and B overlap if (StartA <= EndB) and (EndA >= StartB)
  // Our new contract is [start, end]
  // Existing contract is [startDate, endDate]
  
  const overlapQuery: Record<string, unknown> = {
    meterId,
    startDate: { $lte: end || new Date('9999-12-31') },
    $or: [
      { endDate: { $gte: start } },
      { endDate: null }
    ]
  };

  if (excludeId) {
    overlapQuery._id = { $ne: excludeId };
  }

  const overlapping = await Contract.findOne(overlapQuery).setOptions({ userId });
  if (overlapping) {
    const periodStr = `${new Date(overlapping.startDate).toLocaleDateString()} — ${overlapping.endDate ? new Date(overlapping.endDate).toLocaleDateString() : 'Present'}`;
    return `Overlaps with existing contract (${overlapping.providerName}) for period: ${periodStr}. Please adjust the dates to avoid overlap.`;
  }
  return null;
}

export async function handleContracts({ req, res, userId, url }: RouteParams) {
  if (req.method === 'GET') {
    const meterId = sanitizeString(url.searchParams.get('meterId'));
    const supplierId = sanitizeString(url.searchParams.get('supplierId'));
    const id = sanitizeString(url.searchParams.get('id'));
    const query = id
      ? { _id: { $eq: id } }
      : (meterId
        ? { meterId: { $eq: meterId } }
        : (supplierId ? { supplierId: { $eq: supplierId } } : {}));
    const contracts = await Contract.find(query)
      .populate('meterId')
      .populate('supplierId')
      .setOptions({ userId })
      .sort({ startDate: -1 });
    res.end(JSON.stringify(contracts));
    return;
  }
  if (req.method === 'POST') {
    const result = contractSchema.safeParse(req.body);
    if (!result.success) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: formatZodError(result.error) }));
      return;
    }

    const { meterId, startDate, endDate, supplierId, supplierName, providerName } = result.data;
    const overlapMeterId = parseObjectId(meterId);
    if (!overlapMeterId) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'Invalid ID' }));
      return;
    }
    
    // Validate overlaps
    const overlapError = await checkContractOverlap({
      meterId: overlapMeterId,
      userId, 
      start: startDate, 
      end: endDate ?? null
    });
    if (overlapError) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: overlapError }));
      return;
    }

    let supplier;
    try {
      supplier = await resolveSupplierIdentity(userId, { supplierId, supplierName, providerName });
    } catch (error) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Supplier required' }));
      return;
    }

    const { supplierId: _ignoredId, supplierName: _ignoredName, providerName: _ignoredProvider, ...fields } = result.data;
    const contract = await Contract.create({
      ...fields,
      supplierId: supplier._id,
      providerName: supplier.name,
      userId,
    });
    
    // Recalculate stats for the user after creating a contract
    await recalculateUserStats(userId);
    
    res.statusCode = 201;
    res.end(JSON.stringify(contract));
    return;
  }
}

async function validateContractUpdate(
  id: mongoose.Types.ObjectId,
  userId: string, 
  data: { startDate?: Date; endDate?: Date | null; meterId?: string }
): Promise<string | null> {
  const { startDate, endDate, meterId } = data;
  if (startDate === undefined && endDate === undefined && meterId === undefined) {
    return null;
  }

  const current = await Contract.findById(id).setOptions({ userId });
  if (!current) {
    return null;
  }

  const overlapMeterId = meterId ? parseObjectId(meterId) : parseObjectId(current.meterId);
  if (!overlapMeterId) {
    return null;
  }

  return checkContractOverlap({
    meterId: overlapMeterId,
    userId, 
    start: startDate || current.startDate, 
    end: endDate === undefined ? (current.endDate ?? null) : endDate,
    excludeId: id
  });
}

export async function handleContractItem({ req, res, userId, path }: RouteParams) {
  const id = parseObjectId(sanitizeString(path.split('/').pop()));
  if (!id) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Invalid ID' }));
    return;
  }

  if (req.method === 'DELETE') {
    await Contract.deleteOne({ _id: id }).setOptions({ userId });
    
    // Recalculate stats for the user after deleting a contract
    await recalculateUserStats(userId);
    
    res.end(JSON.stringify({ message: 'Deleted' }));
    return;
  }
  
  if (req.method !== 'PATCH' && req.method !== 'PUT') {
    return;
  }

  const result = contractUpdateSchema.safeParse(req.body);
  if (!result.success) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: formatZodError(result.error) }));
    return;
  }

  const overlapError = await validateContractUpdate(id, userId, result.data);
  if (overlapError) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: overlapError }));
    return;
  }

  const {
    supplierId, supplierName, providerName,
    meterId, basePrice, workingPrice, startDate, endDate,
  } = result.data;
  const updateFields: Record<string, unknown> = {};
  if (meterId !== undefined) {
    const updateMeterId = parseObjectId(meterId);
    if (!updateMeterId) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'Invalid ID' }));
      return;
    }
    updateFields.meterId = updateMeterId;
  }
  if (basePrice !== undefined) { updateFields.basePrice = Number(basePrice); }
  if (workingPrice !== undefined) { updateFields.workingPrice = Number(workingPrice); }
  if (startDate !== undefined) { updateFields.startDate = new Date(startDate.getTime()); }
  if (endDate !== undefined) {
    updateFields.endDate = endDate === null ? null : new Date(endDate.getTime());
  }
  if (supplierId || supplierName || providerName) {
    try {
      const supplier = await resolveSupplierIdentity(userId, { supplierId, supplierName, providerName });
      updateFields.supplierId = supplier._id;
      updateFields.providerName = supplier.name;
    } catch (error) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Supplier required' }));
      return;
    }
  }

  const updated = await Contract.findOneAndUpdate(
    { _id: id },
    { $set: updateFields },
    { new: true },
  ).setOptions({ userId });
  
  // Recalculate stats for the user after updating a contract
  await recalculateUserStats(userId);
  
  res.end(JSON.stringify(updated));
}
