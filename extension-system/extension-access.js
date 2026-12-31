/* =========================================
   J-SYRO EXTENSION ACCESS
   Loads the logged-in user's plan for the
   standalone Extensions Marketplace page.
========================================= */
(() => {
    "use strict";

    const SUPABASE_URL = "https://sajlcmcotxssyvovykkm.supabase.co";
    const SUPABASE_KEY = "sb_publishable_6_oc0OAP5GXLJatcYM8Osw__8TVvBuX";

    function setFree() {
        window.jSyroAccess = {
            plan: "free",
            role: "user",
            status: "active",
            isAdmin: false,
            hasPro: false,
            hasWorkApps: false,
            hasBusiness: false,
            hasAllAccess: false
        };
    }

    function announce() {
        window.dispatchEvent(new CustomEvent("jsyro:access-change"));
    }

    async function loadAccess() {
        setFree();

        try {
            if (!window.supabase || typeof window.supabase.createClient !== "function") {
                return;
            }

            const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
            const { data: sessionData } = await client.auth.getSession();
            const user = sessionData?.session?.user;
            if (!user) return;

            const { data: planData, error } = await client
                .from("user_plans")
                .select("plan,status,role,expires_at")
                .eq("user_id", user.id)
                .maybeSingle();

            if (error || !planData) return;

            const rawPlan = String(planData.plan || "free").trim().toLowerCase();
            const plan = rawPlan === "workapps"
                ? "work_apps"
                : rawPlan === "allaccess"
                    ? "all_access"
                    : rawPlan;

            const role = String(planData.role || "user").trim().toLowerCase();
            const status = String(planData.status || "active").trim().toLowerCase();
            const expiryDate = planData.expires_at ? new Date(planData.expires_at) : null;
            const isExpired = expiryDate && expiryDate.getTime() < Date.now();

            const isAdmin = role === "admin";
            const isActive = status === "active" && !isExpired;

            window.jSyroAccess = {
                plan,
                role,
                status,
                isAdmin,
                hasPro: isAdmin || (isActive && plan === "pro"),
                hasWorkApps: isAdmin || (isActive && plan === "work_apps"),
                hasBusiness: isAdmin || (isActive && plan === "business"),
                hasAllAccess: isAdmin || (isActive && plan === "all_access")
            };

            announce();
        } catch (error) {
            console.warn("J-SYRO access check failed", error);
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", loadAccess);
    } else {
        loadAccess();
    }

    window.jSyroRefreshAccess = loadAccess;
})();
