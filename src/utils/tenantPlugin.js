const mongoose = require('mongoose');
const { getTenantContext } = require('./tenantContext');

const EMPTY_TENANT_ID = new mongoose.Types.ObjectId('000000000000000000000000');

const getScopedCompanyObjectId = () => {
  const ctx = getTenantContext();
  if (!ctx || ctx.bypassTenant) {
    return null;
  }
  if (!ctx.companyId) {
    return EMPTY_TENANT_ID;
  }
  if (ctx.companyId instanceof mongoose.Types.ObjectId) {
    return ctx.companyId;
  }
  if (mongoose.Types.ObjectId.isValid(ctx.companyId)) {
    return new mongoose.Types.ObjectId(ctx.companyId);
  }
  return EMPTY_TENANT_ID;
};

const QUERY_HOOKS = [
  'find',
  'findOne',
  'findOneAndUpdate',
  'findOneAndDelete',
  'findOneAndReplace',
  'count',
  'countDocuments',
  'updateOne',
  'updateMany',
  'deleteOne',
  'deleteMany',
  'distinct',
];

const tenantPlugin = (schema) => {
  if (!schema.path('companyId')) {
    schema.add({
      companyId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Company',
        index: true,
        default: null,
      },
    });
  }

  function applyTenantFilter(next) {
    const options = typeof this.getOptions === 'function' ? this.getOptions() : {};
    if (options && options.skipTenantFilter) {
      return next();
    }
    const companyObjectId = getScopedCompanyObjectId();
    if (companyObjectId) {
      this.where({ companyId: companyObjectId });
    }
    return next();
  }

  QUERY_HOOKS.forEach((hook) => {
    schema.pre(hook, applyTenantFilter);
  });

  schema.pre('aggregate', function (next) {
    const options = this.options || {};
    if (options.skipTenantFilter) {
      return next();
    }
    const companyObjectId = getScopedCompanyObjectId();
    if (companyObjectId) {
      this.pipeline().unshift({ $match: { companyId: companyObjectId } });
    }
    return next();
  });

  function attachCompanyIdOnDoc(next) {
    const companyObjectId = getScopedCompanyObjectId();
    if (companyObjectId && !this.companyId) {
      this.companyId = companyObjectId;
    }
    return next();
  }

  schema.pre('validate', attachCompanyIdOnDoc);
  schema.pre('save', attachCompanyIdOnDoc);

  schema.pre('insertMany', function (next, docs) {
    const companyObjectId = getScopedCompanyObjectId();
    if (companyObjectId && Array.isArray(docs)) {
      docs.forEach((doc) => {
        if (doc && !doc.companyId) {
          doc.companyId = companyObjectId;
        }
      });
    }
    return next();
  });
};

module.exports = tenantPlugin;
