# Meritain EOB Exporter

A Chrome Extension to bulk export Explanation of Benefits (EOB) PDFs from the Meritain Health member portal.

## Features
- Extracts claim metadata (Patient, Date, Provider, Amount, etc.)
- Automatically paginates through all claims currently displayed on the page.
- Downloads EOB PDFs into beautifully organized folders: `Meritain_EOBs/[Year]/[Patient_Name]/[YYYY_MM_DD]_[Provider]_[ClaimNumber].pdf`
- Generates a `CSV` index file containing all claim details and local file paths.

## Installation
1. Open Google Chrome and navigate to `chrome://extensions/`.
2. Toggle **Developer mode** ON (in the top right corner).
3. Click **Load unpacked** (in the top left).
4. Select the `meritain-eob-exporter` folder.
5. Pin the extension to your toolbar for easy access.

## Usage
1. Log in to your Meritain member portal.
2. Navigate to the **Claims Summary** page: [https://connect.meritain.com/Member/MemberClaim/ClaimSummary](https://connect.meritain.com/Member/MemberClaim/ClaimSummary)
3. Use the website's built-in filters to select the desired **Family Member** and **Date Range**.
4. Wait for the table to update with your filtered claims.
5. Click the "Meritain EOB Exporter" extension icon in your Chrome toolbar.
6. Click **Export Claims & EOBs**.

## How It Works (Under the Hood)
1. **Scraping the Table:** The script reads the HTML `<table>` on the page, extracting the Provider Name, Date of Service, Claim Number, and financial amounts.
2. **Patient Name:** It attempts to grab the currently active patient name from the filter dropdown.
3. **Pagination:** It identifies the "Next" button in the pagination controls and programmatically clicks it, waiting 2.5 seconds for the next page of the table to load, repeating until it has scraped all pages.
4. **Fetching PDFs:** For each claim scraped, it runs a background fetch request to the Meritain claim detail endpoint using your active session. It parses that detail page for the PDF download link, and triggers a download via the Chrome Downloads API.
5. **Folder Organization:** It intercepts the download to place it cleanly in a hierarchical folder structure on your local drive before finally exporting the CSV manifest.