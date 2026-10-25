---
name: Vehicle check-in scope
description: User-defined check-in workflow and design approval boundary.
---

For New-stage Check In, use the user's supplied vehicle check-in reference for information and design. Fetch customer and vehicle details from the booking as read-only information; these cannot be edited at check-in. Only mileage and fuel tank level / battery charging percentage can be added in these sections. Technician assignment and bay number belong in the next step, not the arrival form.

Check In must open a pop-up, not a separate page. Only sections 1 (customer) and 2 (vehicle) are prefilled from the booking. Section 3 service requirements onward is entered at check-in: service choices, vehicle condition, valuables confirmation, terms, and signature. Use a polished multi-view car diagram.

**Why:** The user explicitly requested this separation and asked to see the design before implementation.

**How to apply:** Keep prototypes separate from the live workflow until the user approves integration. Keep service advisor distinct from technician assignment. Do not treat demo prefill, customer confirmations, or signatures as real customer data or consent.
