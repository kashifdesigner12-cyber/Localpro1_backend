const normalizeRole = (role) =>
  typeof role === "string" ? role.trim().toLowerCase() : "";

const getUserRoles = (user) => {
  const roles = new Set();

  const primaryRole = normalizeRole(user?.role);
  if (primaryRole) {
    roles.add(primaryRole);
  }

  if (Array.isArray(user?.roles)) {
    for (const r of user.roles) {
      const normalized = normalizeRole(r);
      if (normalized) {
        roles.add(normalized);
      }
    }
  }

  return roles;
};

const allowRoles = (...allowedRoles) => {
  const normalizedAllowed = allowedRoles
    .flat()
    .map(normalizeRole)
    .filter(Boolean);

  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    const userRoles = getUserRoles(req.user);

    // Admin has full access across all role-restricted routes
    if (userRoles.has("admin")) {
      return next();
    }

    if (normalizedAllowed.length === 0) {
      return next();
    }

    const isAuthorized = normalizedAllowed.some((role) => userRoles.has(role));

    if (!isAuthorized) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to perform this action.",
      });
    }

    return next();
  };
};

export default allowRoles;