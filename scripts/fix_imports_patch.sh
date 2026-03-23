#!/bin/bash
# =============================================================================
# fix_imports_patch.sh
# --------------------
# 
# Applies compatibility fixes to a local copy of 00_ITGC_IMPORTS.py
# if it exists in the repository.
#
# FIXES APPLIED:
#   1. In get_usr02_data(): replace "return agr_users" with "return user02"
#   2. In get_active_users_roles(): call get_usr02_data() instead of get_agr_user_data()
#
# USAGE:
#   ./scripts/fix_imports_patch.sh
#
# NOTES:
#   - This script is optional and only needed if you have a local copy of
#     00_ITGC_IMPORTS.py in the repository.
#   - The script is safe to run multiple times (idempotent).
#   - If the file does not exist, the script exits with a friendly message.
#
# =============================================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(dirname "$SCRIPT_DIR")"
IMPORTS_FILE="$REPO_ROOT/notebooks/00_ITGC_IMPORTS.py"

echo "================================================================================"
echo "ITGC Imports Patch Script"
echo "================================================================================"

# Check if the file exists
if [ ! -f "$IMPORTS_FILE" ]; then
    echo ""
    echo "ℹ️  File not found: $IMPORTS_FILE"
    echo ""
    echo "   This script is optional and only needed if you have a local copy of"
    echo "   00_ITGC_IMPORTS.py in the repository for local testing."
    echo ""
    echo "   Normally, 00_ITGC_IMPORTS.py is uploaded separately to your Fabric"
    echo "   workspace and called via the orchestrator."
    echo ""
    exit 0
fi

echo ""
echo "Found: $IMPORTS_FILE"
echo ""
echo "Applying compatibility patches..."
echo ""

# Backup the original file
BACKUP_FILE="${IMPORTS_FILE}.backup"
if [ ! -f "$BACKUP_FILE" ]; then
    cp "$IMPORTS_FILE" "$BACKUP_FILE"
    echo "✓ Backup created: $BACKUP_FILE"
fi

# Fix 1: Replace "return agr_users" with "return user02" in get_usr02_data
echo ""
echo "Patch 1: Fixing return statement in get_usr02_data()..."
if grep -q "return agr_users" "$IMPORTS_FILE"; then
    sed -i.tmp 's/return agr_users/return user02/g' "$IMPORTS_FILE"
    rm -f "${IMPORTS_FILE}.tmp"
    echo "  ✓ Changed: return agr_users → return user02"
else
    echo "  ℹ️  No changes needed (already patched or not found)"
fi

# Fix 2: Update get_active_users_roles to call get_usr02_data instead of get_agr_user_data
echo ""
echo "Patch 2: Updating get_active_users_roles() call..."
if grep -q "get_agr_user_data(AGR_USERS_PATH" "$IMPORTS_FILE"; then
    sed -i.tmp 's/get_agr_user_data(AGR_USERS_PATH, EXPECTED_COLS_AGR_USERS)/get_usr02_data(USR02_PATH, EXPECTED_COLS_USR_02)/g' "$IMPORTS_FILE"
    rm -f "${IMPORTS_FILE}.tmp"
    echo "  ✓ Changed: get_agr_user_data(...) → get_usr02_data(...)"
else
    echo "  ℹ️  No changes needed (already patched or not found)"
fi

echo ""
echo "================================================================================"
echo "✓ Patching complete!"
echo "================================================================================"
echo ""
echo "Summary:"
echo "  - Fixed get_usr02_data() return statement"
echo "  - Fixed get_active_users_roles() to call get_usr02_data()"
echo ""
echo "The file is ready for local testing or manual inspection before uploading"
echo "to Fabric."
echo ""
