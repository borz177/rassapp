// Единая тарифная граница для кабинета клиента в приложении и API.
export const customerPortalPlanAllowed = plan => ['STANDARD', 'BUSINESS', 'BUSINESS_PRO'].includes(plan);

export const canManageCustomerPortal = (user, now = Date.now()) => {
    if (user?.blocked || !['admin', 'manager'].includes(user?.role)) return false;
    if (user.role === 'admin') return true;
    let subscription = user.subscription;
    if (typeof subscription === 'string') {
        try { subscription = JSON.parse(subscription); } catch { return false; }
    }
    return customerPortalPlanAllowed(subscription?.plan)
        && new Date(subscription?.expiresAt).getTime() >= now;
};
