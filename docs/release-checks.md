# Manual release checks

Use a staging build with test accounts, disposable inventory and simulated payments. Keep real customer data out of screenshots. These checks complement the [automated suite](../README.md#testing).

Record the commit, browser version, viewport and payment mode. Mark each check **passed**, **failed** or **skipped** with a reason. For a failure, include the steps, expected behavior and observed result.

## Mobile navigation and search

- [ ] At 320 and 390 CSS pixels wide, use the bottom menu shortcut. Confirm the sticky header leaves the search field accessible.
- [ ] Enter a drink name with the on-screen keyboard open. Check that the result and its add button remain reachable by scrolling.
- [ ] Choose a conflicting category, then select **Reset**. Confirm the complete menu returns without horizontal scrolling.

## Keyboard ordering

- [ ] Starting at the address bar, use Tab to reach the menu and open drink customization. Check that the focus indicator stays visible.
- [ ] Move forward and backward through the open dialog. Flag any focus that lands on the page behind it.
- [ ] Dismiss the dialog and check that keyboard navigation resumes at the drink you were editing.

## Theme changes

- [ ] Switch to Dark Roast, reload in the same browser profile and verify that the choice persists with local storage enabled.
- [ ] Compare stock labels, disabled buttons and checkout errors in both themes. Verify that the text conveys each state without relying on color.
- [ ] Restore the original theme before capturing screenshots for comparison.

## Bag recovery

- [ ] Open two tabs on the same storefront address. Add two drinks in one tab and a snack in the other, waiting for each update to appear in both.
- [ ] Record the quantities and total. Select **Clear**, then **Undo** in the same tab before making another edit.
- [ ] Compare both bags with the recorded values. Reload the second tab and check that the recovered quantities persist.

## Shared devices

- [ ] Sign in with a test account that has a previous order. Open the history in a second tab.
- [ ] Sign out in the first tab. Check both tabs for lingering pickup details, receipts or loyalty balances.
- [ ] Sign in with a different test account and use browser Back. Flag any private order details from the first account that reappear.

## Last item in stock

- [ ] In an isolated test catalog, set one product to a single serving. Use separate browser profiles for two test customers.
- [ ] Add the serving to both bags before the first customer checks out. Complete one simulated purchase and check the second bag.
- [ ] Verify that the second customer cannot complete another purchase of that serving. Check for one confirmed order and zero remaining stock, then restore the test data.

## Payment handoff

Use a separate Razorpay Test Mode environment for this section. Skip it if only simulated checkout is configured.

- [ ] Open online checkout and dismiss the provider window before paying. Confirm the bag remains editable and no paid order appears.
- [ ] Complete one test payment. Match the receipt amount to the captured amount in the provider dashboard.
- [ ] Cancel the eligible test order once. Check the refund in the provider dashboard and verify that inventory returns to its starting level exactly once.

## Storefront asset refresh

- [ ] Load the Express storefront before deployment. Record the main JavaScript filename from the Network panel.
- [ ] After a frontend change, reload with caching enabled. Compare the filename with the one in the new build’s `dist/index.html`. Unchanged bundles can retain their names.
- [ ] Confirm the referenced assets load successfully. If only a hard refresh works, record the HTML cache headers and the old and new filenames for investigation.
