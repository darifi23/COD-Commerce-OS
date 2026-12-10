// SenditDistrict — the synced Sendit district/rate list (DATABASE_SCHEMA
// §12, Sendit addition). The list is fetched from GET /districts on
// connect and refreshed weekly (job `sendit.districts_sync`); it is the
// SOURCE OF TRUTH for Sendit rates. The Casablanca tariff from research
// (19 DH Casa / 35 DH big cities / 39–45 DH remote) is REFERENCE ONLY
// and is never hardcoded anywhere — rates come from this collection.
import mongoose from 'mongoose';

const { Schema } = mongoose;

const senditDistrictSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    // Provider district id (Sendit's own id/code for the district).
    districtId: { type: String, required: true, trim: true, maxlength: 100 },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    nameAr: { type: String, default: null, trim: true, maxlength: 200 },
    city: { type: String, default: null, trim: true, maxlength: 200 },
    // Shipping rate in integer centimes, as reported by Sendit. Null
    // when Sendit did not report a rate for this district — never a
    // hardcoded fallback. The validator is null-tolerant for exactly
    // that reason.
    rateMinor: {
      type: Number,
      default: null,
      min: 0,
      validate: {
        validator: (v) => v === null || v === undefined || Number.isInteger(v),
        message: 'Money must be an integer number of minor units',
      },
    },
    deliveryDaysMin: { type: Number, default: null, min: 0 },
    deliveryDaysMax: { type: Number, default: null, min: 0 },
    // In Casablanca and Mohammedia Sendit's districts ARE neighbourhoods
    // — a parcel there is addressed by its neighbourhood district.
    isNeighbourhood: { type: Boolean, default: false },
    syncedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

senditDistrictSchema.index(
  { workspaceId: 1, districtId: 1 },
  { unique: true, name: 'sendit_districts_workspace_district_unique' },
);
senditDistrictSchema.index({ workspaceId: 1, city: 1 }, { name: 'sendit_districts_workspace_city' });
senditDistrictSchema.index({ workspaceId: 1, name: 1 }, { name: 'sendit_districts_workspace_name' });

export default mongoose.model('SenditDistrict', senditDistrictSchema);
