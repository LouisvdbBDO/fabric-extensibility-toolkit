# ITGC Analysis Launcher - Deployment Guide

## Quick Summary
You're deploying to: **Workspace** `f08e8aad-4319-4aad-b2e3-5ace94c10c97` → **Folder** `Louis VDB / ITGC Item Test`

---

## Pre-Deployment Checklist

### ✅ What You Need Before Starting

1. **Entra App Registration** (for frontend authentication)
   - [ ] Application ID (paste into `FRONTEND_APPID` in `.env.test`)
   - [ ] Redirect URI configured: `https://localhost:60006` (for local dev)
   - [ ] Redirect URI configured: Your Fabric frontend URL (for production)

2. **SharePoint Site Information** (for client folder discovery)
   - [ ] SharePoint site ID (format: `hostname,site-guid,web-guid`)
   - [ ] Paste into `SP_SITE_ID` in `.env.test`

3. **Runtime Notebooks Uploaded** (already done ✓)
   - [ ] `00_ITGC_IMPORTS` notebook in demo workspace
   - [ ] `01_ITGC_Calculations` notebook in demo workspace
   - [ ] Note their **Item IDs** (right-click → Properties → ID)

4. **PowerShell 7+** (for build scripts)
   ```powershell
   $PSVersionTable.PSVersion
   # Should show: Major=7, Minor=*, etc.
   ```

---

## Step 1: Update Configuration Files

### Update `.env.test` with Your Values

Edit `Workload/.env.test`:

```powershell
# Already set:
FABRIC_WORKSPACE_ID=f08e8aad-4319-4aad-b2e3-5ace94c10c97

# TODO: Update these fields:
FRONTEND_APPID=<YOUR_ENTRA_APP_ID>
SP_SITE_ID=<YOUR_SHAREPOINT_SITE_ID>
ITGC_IMPORTS_NOTEBOOK_ID=<ID_FROM_IMPORTS_NOTEBOOK>
ITGC_CALC_NOTEBOOK_ID=<ID_FROM_CALC_NOTEBOOK>
```

**How to find these IDs:**
- **FRONTEND_APPID**: Entra ID → App registrations → Your app → Application (client) ID
- **SP_SITE_ID**: GET https://graph.microsoft.com/v1.0/sites/{hostname}:/sites/{site-name}
- **Notebook IDs**: Fabric → right-click notebook → Properties → ID

---

## Step 2: Build the Frontend

### Verify Node/NPM Installed

```powershell
node --version  # v16+ required
npm --version   # v8+ required
```

### Install Dependencies

```powershell
cd "Workload"
npm install
```

**If npm install fails with errors:** (common issue with OneDrive paths)
```powershell
npm install --no-audit --no-fund
```

### Build for Test Environment

```powershell
# Build using .env.test configuration
npm run build:test

# Build output location: ../build/Frontend
# Should see: "webpack compiled successfully"
```

**Expected output:**
```
✓ webpack compiled successfully
assets/
  bundle.xxx.js (main bundle ~200KB)
  vendor.xxx.js (dependencies ~1.5MB)
  ...
```

---

## Step 3: Create Item in Fabric UI (Manual)

### Navigate to Your Folder

1. Open **https://app.fabric.microsoft.com**
2. Go to workspace: `f08e8aad-4319-4aad-b2e3-5ace94c10c97`
3. Navigate to folder: **Louis VDB** → **ITGC Item Test**
4. Click **+ New** → **More options**

### Create Using Deployment Package (Option A - Recommended for Dev)

1. In the "New item" dialog, look for **"ItgcAnalysisLauncher"** or similar item type
2. If not listed, you may need to:
   - Deploy the workload manifest first, OR
   - Create a custom item using the Workload API

### Create Manual Item (Option B - Quick Testing)

If the item type isn't available yet:

1. Create a **Notebook** item in the folder
2. Name it: `ItgcAnalysisLauncher_Frontend`
3. Upload the built assets from `build/Frontend/`
   - Upload `bundle.xxx.js` and `vendor.xxx.js`
   - Create an `.html` file that references these bundles
   - Upload the HTML wrapper

*This is a workaround for dev testing. Proper item deployment requires workload registration.*

---

## Step 4: Configure Item Settings

Once the item is created:

1. **Item Settings** → **Environment variables**
   - Add all variables from `.env.test`
   - Critical ones:
     - `FABRIC_WORKSPACE_ID`
     - `ITGC_IMPORTS_NOTEBOOK_ID`
     - `ITGC_CALC_NOTEBOOK_ID`
     - `FRONTEND_APPID`
     - `SP_SITE_ID`

2. **Item Security** → **Permissions**
   - Grant access to `BDO-ITGC-Operators` group (if setting up)

3. **Save & Test**
   - Open the item
   - Verify it loads without errors

---

## Step 5: Full Workload Deployment (Optional)

If you want to register the workload for reuse across your tenant:

### Build Release Package

```powershell
cd "scripts\Build"

# Run build script for test environment
.\BuildRelease.ps1 `
  -WorkloadName "ItgcAnalysisLauncher" `
  -FrontendAppId "<YOUR_ENTRA_APP_ID>" `
  -WorkloadVersion "1.0.0-test" `
  -Environment "test"
```

### Deploy to Fabric

```powershell
cd "../../release"

# Package will be in release/ItgcAnalysisLauncher-1.0.0-test.nupkg
```

**Next steps after package creation:**
- Upload to Fabric Workload Hub (org admin only)
- Or install directly in workspace using Fabric API

---

## Troubleshooting

### Issue: "npm ERR! ERR! 404 Not Found"

**Solution:** Clear npm cache and retry
```powershell
npm cache clean --force
npm install
```

### Issue: "Can't find FRONTEND_APPID"

**Solution:** Ensure you updated `.env.test` with valid Entra App ID

### Issue: "Item type ItgcAnalysisLauncher not found"

**Solution:** Workload hasn't been registered yet. Either:
- Use manual item creation (Option B above), OR
- Deploy the full workload package first (Step 5)

### Issue: "ITGC_IMPORTS_NOTEBOOK_ID doesn't exist"

**Solution:** Verify notebook IDs in Fabric:
1. Go to workspace
2. Right-click notebook → **Properties**
3. Copy the **ID** field
4. Update `.env.test` and rebuild

---

## Environment Files Quick Reference

| File | Purpose | When to Use |
|------|---------|------------|
| `.env.development` | Local dev server | `npm run start` |
| `.env.test` | Build for demo/test | `npm run build:test` |
| `.env.prod` | Build for production | `npm run build:prod` |
| `.env.development.example` | Template/reference | Copy & adapt for local |

---

## Next Steps

1. ✅ Update `.env.test` with your values ← **START HERE**
2. ✅ Run `npm install`
3. ✅ Run `npm run build:test`
4. ✅ Create item manually in Fabric UI
5. ✅ Configure item environment variables
6. ✅ Test the item
7. (Optional) Deploy full workload package

---

## Need Help?

If you encounter issues:
1. Check the **Troubleshooting** section above
2. Review `.env.test` for missing/invalid values
3. Verify notebook IDs exist in Fabric
4. Check browser console for frontend errors (F12)

Good luck with your deployment! 🚀
