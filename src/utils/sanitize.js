const escapeRegex = (str) => {
  if (typeof str !== 'string') return '';
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

const parsePagination = (page, limit, { defaultLimit = 10, maxLimit = 200 } = {}) => {
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const rawLimit = parseInt(limit, 10);
  const limitNum = Math.min(maxLimit, Math.max(1, Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : defaultLimit));
  return {
    pageNum,
    limitNum,
    skip: (pageNum - 1) * limitNum
  };
};

module.exports = { escapeRegex, parsePagination };
