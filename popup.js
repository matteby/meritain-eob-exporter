document.getElementById('debugBtn').addEventListener('click', async () => {
  let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  document.getElementById('debugBtn').innerText = 'Simulating Click & Generating...';
  document.getElementById('debugBtn').disabled = true;
  
  chrome.scripting.executeScript({
    target: { tabId: tab.id },
    function: async () => {
        return new Promise(resolve => {
            let report = "=== Meritain Page Context Debug Data ===\n\n";
            report += `URL: ${window.location.href}\n\n`;
            
            // Dump inputs and labels to figure out custom filters
            report += "--- Search Filters / Inputs on Page ---\n";
            const inputs = document.querySelectorAll('input[type="text"], input[type="search"], select, .filter, [class*="filter"]');
            inputs.forEach(s => {
                report += `Element: ${s.tagName}, ID: ${s.id}, Name: ${s.name}, Class: ${s.className}\n`;
                if (s.tagName === 'INPUT') report += `  Value: ${s.value}\n`;
                if (s.tagName === 'SELECT' && s.selectedIndex >= 0 && s.options[s.selectedIndex]) {
                    report += `  Selected Text: ${s.options[s.selectedIndex].text.trim()}\n`;
                }
            });

            // Dump active elements 
            report += "--- Active Dropdowns/Spans (Custom Selects) ---\n";
            const customSelects = document.querySelectorAll('.select2, .chosen, [role="combobox"], [aria-expanded], button[data-toggle="dropdown"]');
            customSelects.forEach(s => {
                report += `Element: ${s.tagName}, Class: ${s.className}, Text: ${s.innerText.trim().replace(/\\n/g, ' ')}\n`;
            });

            report += "\n--- Headers on Page ---\n";
            const headers = document.querySelectorAll('h1, h2, h3, .patient-name, .member-name');
            headers.forEach(h => {
                report += `${h.tagName} (${h.className}): ${h.innerText.trim().split('\\n')[0]}\n`;
            });
            
            // 1. Find the first 'View' button on the table
            const viewBtn = document.querySelector('a.moreIconCls');
            if (!viewBtn) {
                report += "Could not find a 'View' button. Make sure claims are loaded.\n";
                resolve(report);
                return;
            }

            report += "Found View button: " + viewBtn.outerHTML.replace(/<svg[\s\S]*?<\/svg>/gi, '<svg>...</svg>') + "\n\n";
            
                // 2. Click it!
            viewBtn.click();

            // 3. Wait 4 seconds for the detail modal or expanded row to load via AJAX
            setTimeout(() => {
                report += "--- Modal / Active Area HTML Dump ---\n";
                
                const activeArea = document.querySelector('.modal.in, .modal.show, tr.detail-row, .ui-dialog, #modal-container') || document.body;
                
                // Get a clean version of the modal's inner text to easily find the patient name
                report += "--- TEXT CONTENT ---\n";
                report += activeArea.innerText + "\n\n";
                
                // Also dump the basic HTML structure
                report += "--- HTML CONTENT ---\n";
                report += (activeArea.innerHTML || "").substring(0, 15000) + "\n\n";

                // Attempt to close the modal to clean up the screen
                const closeBtn = document.querySelector('.close, [data-dismiss="modal"], .ui-dialog-titlebar-close');
                if (closeBtn) closeBtn.click();

                resolve(report);
            }, 4000);
        });
    }
  }, (results) => {
    document.getElementById('debugBtn').innerText = 'Bug? Download Page Data';
    document.getElementById('debugBtn').disabled = false;
    
    if (results && results[0] && results[0].result) {
      const blob = new Blob([results[0].result], { type: 'text/plain' });
      chrome.downloads.download({ url: URL.createObjectURL(blob), filename: 'meritain_detail_debug.txt', saveAs: false });
    }
  });
});

document.getElementById('openHelp').addEventListener('click', () => {
  document.getElementById('help-modal').style.display = 'block';
});

document.getElementById('closeHelp').addEventListener('click', () => {
  document.getElementById('help-modal').style.display = 'none';
});

document.getElementById('downloadBtn').addEventListener('click', async () => {
  try {
      let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      
      if (!tab.url.includes("connect.meritain.com/Member/MemberClaim/ClaimSummary")) {
        document.getElementById('status').style.display = 'block';
        document.getElementById('status').innerText = "Error: Please navigate to the Claims Summary page first.";
        return;
      }

      document.getElementById('downloadBtn').innerText = 'Extracting Data...';
      document.getElementById('downloadBtn').disabled = true;
      document.getElementById('status').style.display = 'block';
      document.getElementById('status').innerText = "Analyzing claims pages...\nPlease don't close this popup.";

      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        function: extractAllClaimsData
      }, (results) => {
        if (chrome.runtime.lastError) {
          document.getElementById('status').innerText = "Error: " + chrome.runtime.lastError.message;
          resetButton();
          return;
        }

        if (results && results[0] && results[0].result && results[0].result.length > 0) {
          const claims = results[0].result;
          document.getElementById('status').innerText = `Found ${claims.length} claims.\nStarting background fetch...`;
          
          processClaims(claims);

        } else {
          document.getElementById('status').innerText = "Could not extract any claims. Ensure the table has data rows.";
          console.error("Extraction result:", results);
          resetButton();
        }
      });
  } catch (e) {
      document.getElementById('status').style.display = 'block';
      document.getElementById('status').innerText = "Extension Error: " + e.message;
      console.error(e);
  }
});

function resetButton() {
  document.getElementById('downloadBtn').innerText = 'Export Claims & EOBs';
  document.getElementById('downloadBtn').disabled = false;
}

// This function runs IN THE CONTEXT OF THE WEBPAGE
async function extractAllClaimsData() {
  const allClaims = [];
  
  // Helper to sleep
  const delay = ms => new Promise(res => setTimeout(res, ms));

  // Loop through pagination
  while (true) {
    // Look for the specific table ID or classes, but prioritize the main claimsTable based on the debug data
    const table = document.querySelector('#claimsTable, table.dataTable');
    if (!table) {
        console.error("Could not find table matching #claimsTable or table.dataTable");
        break;
    }

    // The debug data shows a slightly different structure where rows might not have td directly if it's processing
    const tbody = table.querySelector('tbody');
    if (!tbody) {
        console.error("Table found, but no tbody");
        break;
    }
    
    const rows = tbody.querySelectorAll('tr');
    for (let row of rows) {
      if (row.querySelector('.dataTables_empty') || row.innerText.includes('No data available')) continue;
      
      const cells = row.querySelectorAll('td');
      if (cells.length >= 7) {
        const claimStatus = cells[0].innerText.trim();
        const claimType = cells[1].innerText.trim();
        const providerName = cells[2].innerText.trim();
        const dateOfService = cells[3].innerText.trim();
        let claimNumber = cells[4].innerText.trim();
        // Remove the hidden screen-reader text that sometimes gets appended with a newline
        if (claimNumber.includes('\n')) {
            claimNumber = claimNumber.split('\n')[0].trim();
        }
        const billedCharges = cells[5].innerText.trim();
        const youMayOwe = cells[6].innerText.trim();
        
        // Grab the selected patient name from the dropdown on the page
        let patientName = "Unknown_Patient";
        try {
            const patientSelect = document.querySelector('select[name="MemberDependent"], select[id*="dependent"], #MemberId, select.form-control');
            if (patientSelect && patientSelect.options && patientSelect.selectedIndex >= 0 && patientSelect.options[patientSelect.selectedIndex]) {
                patientName = patientSelect.options[patientSelect.selectedIndex].text.trim();
            } else {
                const patientHeading = document.querySelector('.patient-name, .member-name, h2, h3');
                if (patientHeading && patientHeading.innerText) {
                    patientName = patientHeading.innerText.split('\n')[0].trim();
                }
            }
        } catch(e) {
            console.error("Patient name extraction error", e);
        }

        // The View link holds important data attributes we might need to construct the URL
        const viewLink = row.querySelector('a.moreIconCls');
        const dataClaimType = viewLink ? viewLink.getAttribute('data-claimtype') : claimType;
        const dataClaimNumber = viewLink ? viewLink.getAttribute('data-claimnumber') : claimNumber;

        // Try to parse the year out of the date (MM/DD/YYYY)
        let year = "Unknown_Year";
        let sortableDate = dateOfService ? dateOfService.replace(/\//g, '_') : "Unknown_Date"; // Fallback if parsing fails
        if (dateOfService && dateOfService.length === 10) {
           const parts = dateOfService.split('/');
           if (parts.length === 3) {
               // Assuming MM/DD/YYYY format
               year = parts[2];
               sortableDate = `${parts[2]}_${parts[0]}_${parts[1]}`; // YYYY_MM_DD
           }
        }

        allClaims.push({
          patientName,
          claimStatus,
          claimType,
          providerName,
          dateOfService,
          sortableDate,
          claimNumber,
          billedCharges,
          youMayOwe,
          year,
          dataClaimType,
          dataClaimNumber
        });
      }
    }

    // Check for next page
    const nextBtn = document.querySelector('#claimsTable_next:not(.disabled)');
    if (nextBtn) {
      nextBtn.click();
      // Wait for table to reload (dumb wait, could be improved with MutationObserver but fine for prototype)
      await delay(2500); 
    } else {
      break; // No more pages
    }
  }

  // Navigate back to the first page just to be polite
  const firstBtn = document.querySelector('#claimsTable_previous');
  // keep clicking prev until disabled
  while(document.querySelector('#claimsTable_previous:not(.disabled)')){
      document.querySelector('#claimsTable_previous').click();
      await delay(1000);
  }

  return allClaims;
}

async function processClaims(claims) {
  const statusDiv = document.getElementById('status');
  const enrichedClaims = [];
  
  // Create a unique timestamp string for this export session (YYYYMMDD_HHMMSS)
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const exportTimestamp = `${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  
  // We will cache the true dependent name once we find it, so we don't have to guess for subsequent claims
  let cachedTrueDependentName = null;

  for (let i = 0; i < claims.length; i++) {
    const claim = claims[i];
    statusDiv.innerText = `Fetching details for claim ${i+1}/${claims.length}\n(${claim.claimNumber})`;
    
    // Apply cached name if we have one
    if (cachedTrueDependentName) {
        claim.patientName = cachedTrueDependentName;
    }
    
    // 1. Calculate filename and folder first so we have them available
    const safeProvider = claim.providerName.toLowerCase().replace(/[^a-z0-9]/gi, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
    const safePatient = claim.patientName.toLowerCase().replace(/[^a-z0-9]/gi, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
    const cleanClaimNumber = claim.claimNumber.replace(/[^a-zA-Z0-9]/g, ''); // Keep original casing for claim number
    const folderPath = `meritain_eobs_${exportTimestamp}/${claim.year}/${safePatient}`;
    const filename = `${claim.sortableDate}_${safeProvider}_${cleanClaimNumber}.pdf`;

    let pdfUrl = "";
    let waitForDownload = null;
    let extractedDependentNameFromModal = null;
    
    try {
        let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        
        let detailResult = null;
        let retryCount = 0;
        let rowFound = false;

        while (!rowFound && retryCount < 5) {
            // Step 1: Open the modal to extract the exact name (if we don't already have it cached)
            detailResult = await chrome.scripting.executeScript({
              target: { tabId: tab.id },
          args: [claim.dataClaimNumber, !!cachedTrueDependentName],
          function: async (claimNum, hasCachedName) => {
             return new Promise(resolve => {
                try {
                    // Force the click using native Javascript in case KnockoutJS is blocking synthetic clicks
                    const links = Array.from(document.querySelectorAll('a.moreIconCls'));
                    const link = links.find(el => el.getAttribute('data-claimnumber') === claimNum);
                    
                    if (!link) { resolve("ROW_NOT_FOUND_" + claimNum); return; }
                    
                    // Simulate a full human click sequence to bypass framework restrictions
                    const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window });
                    const mouseup = new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window });
                    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true, view: window });
                    
                    link.dispatchEvent(mousedown);
                    link.dispatchEvent(mouseup);
                    link.dispatchEvent(clickEvent);

                    // If it has an onclick handler, try executing it directly just in case
                    const onClickStr = link.getAttribute('onclick');
                    if (onClickStr && !onClickStr.includes('void(0)')) {
                        try { eval(onClickStr); } catch(e) {}
                    }

                    // Polling loop to wait for modal and button to appear (max 8 seconds)
                    let attempts = 0;
                    const checkInterval = setInterval(() => {
                        attempts++;
                        
                        // Extract exact patient name from the modal details table
                        let extractedPatientName = null;
                        if (!hasCachedName) {
                            try {
                                // Look for the "Patient" or "Patient Name" label anywhere in the modal text
                                const activeArea = document.querySelector('.modal.in, .modal.show, tr.detail-row, .ui-dialog, #modal-container, body');
                                if (activeArea) {
                                    // Try structural parsing first
                                    const detailHeaders = Array.from(activeArea.querySelectorAll('th, td, dt'));
                                    const patientLabel = detailHeaders.find(h => h.innerText.toLowerCase().trim() === 'patient' || h.innerText.toLowerCase().trim() === 'patient name');
                                    
                                    if (patientLabel) {
                                        let nextCell = patientLabel.nextElementSibling;
                                        if (nextCell) {
                                            extractedPatientName = nextCell.innerText.trim();
                                        }
                                    }
                                    
                                // Fallback: Raw text regex matching "Patient Name\tTAYLOR EBY"
                                if (!extractedPatientName || extractedPatientName.length > 30) {
                                    const text = activeArea.innerText;
                                    // Match "Patient" or "Patient Name" followed by whitespace, then capture EXACTLY two words.
                                    // This prevents grabbing trailing table data if the HTML structure is missing line breaks.
                                    const match = text.match(/Patient(?: Name)?[\s\t]+([A-Z][a-zA-Z]+\s+[A-Z][a-zA-Z]+)/i);
                                    if (match && match[1]) {
                                        extractedPatientName = match[1].trim();
                                    }
                                }
                                    }
                                }
                            } catch(e) {}
                        }

                        const eobBtns = Array.from(document.querySelectorAll('button'));
                        const eobBtn = eobBtns.find(b => 
                            (b.className && b.className.includes('claimViewSubmitBtns')) ||
                            (b.getAttribute('title') && b.getAttribute('title').includes('EOB'))
                        );

                        // Only proceed if we have BOTH the button AND the patient name
                        // OR if we've waited too long (e.g. 2.5 seconds) and we at least have the button
                        if (eobBtn && (hasCachedName || extractedPatientName || attempts > 5)) {
                            clearInterval(checkInterval);
                            
                            // Return the patient name BEFORE clicking the button so popup.js can register the exact download path
                            resolve(extractedPatientName ? `MODAL_READY|${extractedPatientName}` : "MODAL_READY");

                        } else if (attempts >= 16) { // 16 * 500ms = 8 seconds timeout
                            clearInterval(checkInterval);
                            // Cleanup modal
                            const closeBtns = Array.from(document.querySelectorAll('button, a'));
                            const closeBtn = closeBtns.find(b => 
                                (b.className && b.className.includes('close')) || 
                                b.getAttribute('data-dismiss') === 'modal'
                            );
                            if (closeBtn) {
                                closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                            }
                            resolve("NO_EOB_BTN_FOUND");
                        }
                    }, 500);

                } catch (e) {
                    resolve("OUTER_ERROR_" + e.message);
                }
             });
          }
        });
        
        if (detailResult && detailResult[0] && detailResult[0].result) {
            const res = detailResult[0].result;
            
            if (res.startsWith("ROW_NOT_FOUND")) {
                pdfUrl = res;
                retryCount++;
                statusDiv.innerText = `Navigating to next page to find claim...\n(${claim.claimNumber})`;
                
                // Click the next page button and wait for table to reload
                await chrome.scripting.executeScript({
                    target: { tabId: tab.id },
                    function: () => {
                        const nextBtn = document.querySelector('#claimsTable_next:not(.disabled)');
                        if (nextBtn) nextBtn.click();
                    }
                });
                await new Promise(resolve => setTimeout(resolve, 2500));
                continue; // Restart the while loop
            }
            
            if (res.includes("|")) {
                const parts = res.split("|");
                const realPatientName = parts[1];
                if (realPatientName && realPatientName !== "Unknown_Patient") {
                    claim.patientName = realPatientName;
                    cachedTrueDependentName = realPatientName; // Cache it globally
                    
                    // Recalculate folderPath and filename now that we absolutely know the real patient
                    const safeProvider = claim.providerName.toLowerCase().replace(/[^a-z0-9]/gi, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
                    const safePatient = claim.patientName.toLowerCase().replace(/[^a-z0-9]/gi, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
                    const cleanClaimNumber = claim.claimNumber.replace(/[^a-zA-Z0-9]/g, '');
                    
                    // Recalculate sortableDate as YYYY_MM_DD
                    let sortableDate = claim.dateOfService ? claim.dateOfService.replace(/\//g, '_') : "Unknown_Date";
                    if (claim.dateOfService && claim.dateOfService.length === 10) {
                       const parts = claim.dateOfService.split('/');
                       if (parts.length === 3) {
                           sortableDate = `${parts[2]}_${parts[0]}_${parts[1]}`;
                       }
                    }
                    
                    folderPath = `meritain_eobs_${exportTimestamp}/${claim.year}/${safePatient}`;
                    filename = `${sortableDate}_${safeProvider}_${cleanClaimNumber}.pdf`;
                }
            }
            
            // NOW that the folder path is 100% accurate, we prime the background script
            await chrome.runtime.sendMessage({
                type: "REGISTER_DOWNLOAD",
                folderPath: folderPath,
                filename: filename
            });
            
            // Set up our queue polling 
            waitForDownload = new Promise(resolve => {
                const startTime = Date.now();
                const checkInterval = setInterval(() => {
                    chrome.runtime.sendMessage({ type: "CHECK_QUEUE_EMPTY" }, (response) => {
                        if (chrome.runtime.lastError) {
                            clearInterval(checkInterval);
                            resolve("ERROR");
                            return;
                        }
                        if (response && response.isEmpty) {
                            clearInterval(checkInterval);
                            resolve("SUCCESS");
                        } else if (Date.now() - startTime > 12000) {
                            clearInterval(checkInterval);
                            resolve("TIMEOUT");
                        }
                    });
                }, 500); 
            });

            // FINALLY, tell the injected script to actually click the download button!
            const downloadTrigger = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                function: async () => {
                    return new Promise(resolve => {
                        const eobBtns = Array.from(document.querySelectorAll('button'));
                        const eobBtn = eobBtns.find(b => 
                            (b.className && b.className.includes('claimViewSubmitBtns')) ||
                            (b.getAttribute('title') && b.getAttribute('title').includes('EOB'))
                        );
                        
                        if (eobBtn) {
                            try {
                                const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window });
                                const mouseup = new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window });
                                const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true, view: window });
                                
                                eobBtn.dispatchEvent(mousedown);
                                eobBtn.dispatchEvent(mouseup);
                                eobBtn.dispatchEvent(clickEvent);
                            } catch(clickErr) {
                                resolve("CLICK_FAILED_" + clickErr.message);
                                return;
                            }
                            
                            // Wait a short bit, then close the modal
                            setTimeout(() => {
                                const closeBtns = Array.from(document.querySelectorAll('button, a'));
                                const closeBtn = closeBtns.find(b => 
                                    (b.className && b.className.includes('close')) || 
                                    b.getAttribute('data-dismiss') === 'modal'
                                );
                                if (closeBtn) {
                                    closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                                }
                                
                                resolve("DOWNLOAD_TRIGGERED");
                            }, 2500);
                        } else {
                            resolve("NO_EOB_BTN_FOUND");
                        }
                    });
                }
            });
            
            if (downloadTrigger && downloadTrigger[0] && downloadTrigger[0].result) {
                pdfUrl = downloadTrigger[0].result;
            }
            rowFound = true;
        }

        } // End of while loop

    } catch (e) {
        console.error("Error fetching detail for " + claim.claimNumber, e);
        pdfUrl = "ERROR_IN_POPUP: " + e.message;
    }

    if (pdfUrl === "DOWNLOAD_TRIGGERED") {
        statusDiv.innerText = `Waiting for download to begin...\n(${claim.claimNumber})`;
        await waitForDownload;
        pdfUrl = "Downloaded via Browser UI";
        // A very brief 500ms sleep to ensure Chrome UI settles before the next click
        await new Promise(resolve => setTimeout(resolve, 500));
    } else {
        // If no download was triggered (e.g., error), sleep briefly to avoid loop spam
        await new Promise(resolve => setTimeout(resolve, 1000));
    }

    enrichedClaims.push({
      ...claim,
      pdfUrl,
      folderPath,
      filename
    });
  }

  statusDiv.innerText = `Finished fetching claims.\nGenerating CSV index...`;
  
  // Group claims by Year and Patient for separate CSVs
  const groupedClaims = {};
  enrichedClaims.forEach(c => {
      const key = `${c.year}_${c.patientName}`;
      if (!groupedClaims[key]) {
          groupedClaims[key] = [];
      }
      groupedClaims[key].push(c);
  });

  // Generate a separate CSV for each group
  Object.keys(groupedClaims).forEach(key => {
      generateCSV(groupedClaims[key], key);
  });
  
  // Start the verification step
  statusDiv.innerText = `Verifying downloads...\nChecking filesystem for ${claims.length} PDFs.`;
  
  setTimeout(() => {
      const expectedPaths = enrichedClaims.map(c => c.filename);
      
      chrome.runtime.sendMessage({
          type: "VERIFY_DOWNLOADS",
          count: claims.length,
          expectedFilenames: expectedPaths
      }, (verification) => {
          if (chrome.runtime.lastError) {
              statusDiv.innerHTML = `<b>⚠️ Verification Error</b><br><br>The downloads finished, but we couldn't verify them: ${chrome.runtime.lastError.message}`;
              resetButton();
              return;
          }
          
          if (verification && verification.success) {
              statusDiv.innerHTML = `<b>✅ Success!</b><br><br>Processed and verified ${claims.length} claims.<br><br>Look in your computer's <b>Downloads/meritain_eobs_${exportTimestamp}</b> folder for your files and the CSV index.`;
          } else {
              statusDiv.innerHTML = `<b>⚠️ Partial Success</b><br><br>Processed ${claims.length} claims, but some PDFs may not have downloaded to the correct folder.<br><br><button id="debugFailBtn" style="padding: 5px; font-size: 10px; margin-top: 10px;">Download Failure Report</button>`;
              
              // Attach listener to the dynamic debug button
              setTimeout(() => {
                  const debugBtn = document.getElementById('debugFailBtn');
                  if (debugBtn) {
                      debugBtn.addEventListener('click', () => {
                          const debugBlob = new Blob([
                              "=== VERIFICATION FAILURE REPORT ===\n\n",
                              "Missing Files:\n",
                              JSON.stringify(verification ? verification.missing : "Verification object null", null, 2),
                              "\n\nRecent Chrome Downloads Seen:\n",
                              JSON.stringify(verification ? verification.recentDownloads : "Unknown", null, 2),
                              "\n\nClaim Data Sent:\n",
                              JSON.stringify(enrichedClaims, null, 2)
                          ], { type: 'text/plain' });
                          
                          chrome.downloads.download({
                              url: URL.createObjectURL(debugBlob),
                              filename: 'meritain_verification_failure.txt',
                              saveAs: false
                          });
                      });
                  }
              }, 100);
          }
          resetButton();
      });
  }, 6000); // Give chrome plenty of time to finish all downloads before querying
}

function generateCSV(claims, groupKey) {
  // Define CSV headers
  const headers = [
    "Year",
    "Patient Name",
    "Date of Service",
    "Provider Name",
    "Claim Type",
    "Claim Number",
    "Claim Status",
    "Billed Charges",
    "You May Owe",
    "Filename",
    "PDF URL"
  ];

  let csvContent = headers.map(h => `"${h}"`).join(",") + "\n";

  claims.forEach(c => {
    const row = [
      c.year,
      c.patientName,
      c.dateOfService,
      c.providerName,
      c.claimType,
      c.claimNumber,
      c.claimStatus,
      c.billedCharges,
      c.youMayOwe,
      c.filename,
      c.pdfUrl
    ];
    // Escape quotes and wrap in quotes
    csvContent += row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(",") + "\n";
  });

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  
  // Clean up the group key for the filename
  const safeGroupKey = groupKey.toLowerCase().replace(/[^a-z0-9_]/gi, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  const filename = `${claims[0].folderPath}/eob_index_${safeGroupKey}.csv`;
  
  // Register the CSV download so the background script intercepts and names it correctly
  chrome.runtime.sendMessage({
      type: "REGISTER_DOWNLOAD",
      folderPath: claims[0].folderPath,
      filename: `eob_index_${safeGroupKey}.csv`
  }, () => {
      chrome.downloads.download({
        url: url,
        filename: filename, // We still pass it here, but background will intercept it
        saveAs: false
      });
  });
}