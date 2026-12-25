const { AsyncLocalStorage } = require('async_hooks');

const tenantStorage = new AsyncLocalStorage();

const runWithTenant = (context, fn) => tenantStorage.run(context, fn);

const getTenantContext = () => tenantStorage.getStore() || null;

const getActiveCompanyId = () => {
  const ctx = tenantStorage.getStore();
  return ctx?.companyId || null;
};

module.exports = {
  tenantStorage,
  runWithTenant,
  getTenantContext,
  getActiveCompanyId,
};
