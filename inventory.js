let db;
let request = indexedDB.open("InventoryDB", 1);
let pendingUpdates = [];
let pendingTotals = {};
let inventoryTable = null;
let inventoryFiltersBound = false;
request.onupgradeneeded = function (event) {
	let db = event.target.result;
	let store = db.createObjectStore("inventory", { keyPath: "id" });
	store.createIndex("codeIndex", "code");
	let historyStore = db.createObjectStore("history", { autoIncrement: true });
};
request.onsuccess = function (event) { db = event.target.result; };

function resetPendingUpdates() {
        pendingUpdates = [];
        pendingTotals = {};
}

function addPendingUpdate(change) {
        if (!change || typeof change.delta !== "number" || change.delta <= 0) {
                return;
        }
        pendingUpdates.push(change);
        pendingTotals[change.id] = (pendingTotals[change.id] || 0) + change.delta;
}
function importClipboard() {
	let text = document.getElementById("clipboardInput").value;
	let lines = text.split("\n");
	let tx = db.transaction("inventory", "readwrite");
	let store = tx.objectStore("inventory");
	store.clear().onsuccess = function () {
		let count = 0;
		lines.forEach(line => {
			let values = line.split("\t").map(value => value.trim());
			if (values.length === 4) {
				var [batch, code, unit, inventory] = values;
			} else if (values.length >= 10) {
				var [serial, batch, whCode, whName, itemNumber, itemName, unit, qtyWarehousing, qtyOutbound, inventory] = values;
				code = itemNumber;
			} else {
				console.error(`⚠️ Lỗi định dạng dữ liệu ở dòng: ${line}`);
				return;
			}
			inventory = parseFloat(inventory);
			if (!batch || !code || isNaN(inventory)) {
				console.warn(`⚠️ Dữ liệu không hợp lệ: ${line}`);
				return;
			}
			if (inventory == 0) {
				console.warn(`⚠️ Bỏ qua inventory = 0: ${line}`);
				return;
			}
			let id = batch + code;
			store.put({ id, batch, code, unit, inventory: inventory });
			count++;
		});
		alert(`📌 Đã nhập thành công ${count} dòng dữ liệu!`);
	};
}
function applyInventoryFilters() {
        if (!inventoryTable) {
                return;
        }

        let filters = [];
        let batchValue = document.getElementById("searchBatch")?.value.trim();
        let codeValue = document.getElementById("searchCode")?.value.trim();

        if (batchValue) {
                filters.push({ field: "batch", type: "like", value: batchValue });
        }

        if (codeValue) {
                filters.push({ field: "code", type: "like", value: codeValue });
        }

        inventoryTable.setFilter(filters);
}

function bindInventoryFilterInputs() {
        if (inventoryFiltersBound) {
                return;
        }

        let batchInput = document.getElementById("searchBatch");
        let codeInput = document.getElementById("searchCode");

        if (batchInput) {
                batchInput.addEventListener("input", applyInventoryFilters);
        }

        if (codeInput) {
                codeInput.addEventListener("input", applyInventoryFilters);
        }

        inventoryFiltersBound = true;
}

function ensureInventoryTable() {
        if (!inventoryTable) {
                document.getElementById("inventoryList").innerHTML = "";
                inventoryTable = new Tabulator("#inventoryList", {
                        data: [],
                        layout: "fitColumns",
                        columns: [
                                { title: "ID", field: "id" },
                                { title: "Batch", field: "batch" },
                                { title: "Code", field: "code" },
                                { title: "Inventory", field: "inventory", hozAlign: "right" },
                                { title: "Unit", field: "unit" }
                        ]
                });
                bindInventoryFilterInputs();
        }

        return inventoryTable;
}

function fetchInventoryData() {
        return new Promise((resolve, reject) => {
                let tx = db.transaction("inventory", "readonly");
                let store = tx.objectStore("inventory");
                let request = store.getAll();

                request.onsuccess = function () {
                        resolve(request.result || []);
                };

                request.onerror = function (event) {
                        reject(event.target.error);
                };
        });
}

async function showInventory() {
        let inputElement = document.getElementById("inventoryCheckInput");
        if (inputElement) {
                inputElement.value = inputElement.value.replaceAll('\t','');
        }

        let ids = (inputElement?.value || "")
                .split("\n")
                .map(id => id.trim())
                .filter(id => id);

        try {
                let data = await fetchInventoryData();
                if (ids.length > 0) {
                        let idSet = new Set(ids);
                        data = data.filter(item => idSet.has(item.id));
                }

                let table = ensureInventoryTable();
                let setDataResult = table.setData(data);
                if (setDataResult && typeof setDataResult.then === "function") {
                        await setDataResult;
                }
                applyInventoryFilters();
        } catch (error) {
                console.error("❌ Lỗi khi hiển thị tồn kho:", error);
                alert("❌ Không thể tải dữ liệu tồn kho.");
        }
}
function reduceStock() {
        let text = document.getElementById("reduceStockInput").value;
        text = text.replaceAll(".0","");
        text = text.replace(/ +/g, "\t");
        document.getElementById("reduceStockInput").value = text;
        let lines = text.split("\n");
        let tx = db.transaction("inventory", "readonly");
        let store = tx.objectStore("inventory");
        let tableHTML = "<table border='1' id='table1'><tr><th>Code</th><th>Unit</th><th>Quantity</th><th>Batch</th><th>Space</th><th>Note</th></tr>";
        resetPendingUpdates();
        lines.forEach(line => {
                let [code, unit, quantity] = line.split("\t").map(value => value.trim());
                quantity = parseFloat(quantity);
                if (!code || isNaN(quantity) || quantity <= 0) {
                        return;
                }
                let index = store.index("codeIndex");
                let request = index.getAll(code);
                request.onsuccess = function () {
                        let batches = request.result
                                .map(item => {
                                        let deducted = pendingTotals[item.id] || 0;
                                        let available = item.inventory - deducted;
                                        return { ...item, available: available > 0 ? available : 0 };
                                })
                                .filter(item => item.available > 0)
                                .sort((a, b) => a.available - b.available);

                        let remaining = quantity;
                        for (let item of batches) {
                                if (remaining <= 0) break;
                                let tru_kho = Math.min(item.available, remaining);
                                if (tru_kho <= 0) continue;
                                addPendingUpdate({
                                        id: item.id,
                                        code: item.code,
                                        batch: item.batch,
                                        unit: item.unit,
                                        delta: tru_kho
                                });
                                remaining -= tru_kho;
                                tableHTML += `<tr><td>${item.code}</td><td>${item.unit}</td><td>${tru_kho}</td><td>${item.batch}</td><td>ALL</td><td></td></tr>`;
                        }
                        if (remaining > 0) {
                                let shortage = remaining.toFixed(1);
                                tableHTML += `<tr class="hdd"><td>${code}</td><td>-</td><td>${shortage}</td><td>-</td><td>-</td><td>⚠️ còn thiếu ${shortage}.</td></tr>`;
                        }
                        document.getElementById("reduceStockReview").innerHTML = tableHTML;
                };
        });
}
function confirmReduceStock() {
        if (!Array.isArray(pendingUpdates) || pendingUpdates.length === 0) {
                alert("⚠️ Không có dữ liệu cập nhật tồn kho.");
                return;
        }

        let aggregated = {};
        pendingUpdates.forEach(change => {
                if (!aggregated[change.id]) {
                        aggregated[change.id] = { ...change };
                } else {
                        aggregated[change.id].delta += change.delta;
                }
        });

        let tx = db.transaction(["inventory"], "readwrite");
        let inventoryStore = tx.objectStore("inventory");
        let changesForHistory = [];

        Object.values(aggregated).forEach(change => {
                let request = inventoryStore.get(change.id);
                request.onsuccess = function () {
                        let item = request.result;
                        if (!item) {
                                console.warn(`⚠️ Không tìm thấy dữ liệu cho ID: ${change.id}`);
                                return;
                        }

                        let applied = Math.min(item.inventory, change.delta);
                        if (applied < change.delta) {
                                console.warn(`⚠️ Tồn kho thực tế ít hơn dự kiến cho ${change.id}.`);
                        }

                        if (applied === 0) {
                                return;
                        }

                        item.inventory = item.inventory - applied;
                        inventoryStore.put(item);
                        changesForHistory.push({
                                id: change.id,
                                code: change.code,
                                batch: change.batch,
                                unit: change.unit,
                                delta: applied
                        });
                };
                request.onerror = function (event) {
                        console.error("❌ Lỗi khi truy vấn dữ liệu tồn kho:", event.target.error);
                };
        });

        tx.oncomplete = function () {
                if (changesForHistory.length === 0) {
                        alert("⚠️ Không có thay đổi nào được áp dụng.");
                        resetPendingUpdates();
                        return;
                }

                let historyTx = db.transaction("history", "readwrite");
                let historyStore = historyTx.objectStore("history");
                historyStore.add({
                        timestamp: new Date().toLocaleString(),
                        changes: changesForHistory
                });

                historyTx.oncomplete = function () {
                        alert("✅ Đã cập nhật tồn kho thành công.");
                };

                historyTx.onerror = function (event) {
                        console.error("❌ Lỗi khi ghi lịch sử:", event.target.error);
                        alert("❌ Ghi lịch sử thất bại, nhưng tồn kho đã được cập nhật.");
                };

                resetPendingUpdates();
        };

        tx.onerror = function (event) {
                console.error("❌ Lỗi giao dịch:", event.target.error);
                alert("❌ Giao dịch cập nhật kho thất bại.");
        };
}
function undoUpdate() {
        let historyTx = db.transaction("history", "readonly");
        let historyStore = historyTx.objectStore("history");
        let cursorRequest = historyStore.openCursor(null, "prev");

        cursorRequest.onsuccess = function () {
                let cursor = cursorRequest.result;
                if (!cursor) {
                        alert("⚠️ Không có lịch sử để hoàn tác!");
                        return;
                }

                let lastHistoryEntry = cursor.value;
                let entryKey = cursor.key;
                let inventoryTx = db.transaction("inventory", "readwrite");
                let inventoryStore = inventoryTx.objectStore("inventory");

                lastHistoryEntry.changes.forEach(change => {
                        let request = inventoryStore.get(change.id);
                        request.onsuccess = function () {
                                let item = request.result;
                                if (!item) {
                                        console.warn(`⚠️ Không tìm thấy dữ liệu để hoàn tác cho ID: ${change.id}`);
                                        return;
                                }

                                let delta = typeof change.delta === "number" ? change.delta : 0;
                                item.inventory += delta;
                                inventoryStore.put(item);
                        };
                        request.onerror = function (event) {
                                console.error("❌ Lỗi khi truy vấn dữ liệu để hoàn tác:", event.target.error);
                        };
                });

                inventoryTx.oncomplete = function () {
                        let deleteTx = db.transaction("history", "readwrite");
                        deleteTx.objectStore("history").delete(entryKey);
                        deleteTx.oncomplete = function () {
                                alert("🔄 Đã hoàn tác cập nhật!");
                        };
                        deleteTx.onerror = function (event) {
                                console.error("❌ Lỗi khi xóa lịch sử sau khi hoàn tác:", event.target.error);
                                alert("⚠️ Đã hoàn tác tồn kho nhưng không thể xóa lịch sử.");
                        };
                };
        };

        cursorRequest.onerror = function (event) {
                console.error("❌ Lỗi khi truy vấn lịch sử:", event.target.error);
        };
}

function showHistory() {
    let tx = db.transaction("history", "readonly");
    let historyStore = tx.objectStore("history");
    let request = historyStore.getAll();

    request.onsuccess = function () {
        let data = request.result.slice(-10); // Lấy 10 bản ghi cuối
        let tableHTML = "<table border='1'><tr><th>Thời gian</th><th>ID</th><th>Batch</th><th>Code</th><th>Số lượng điều chỉnh</th></tr>";

        data.forEach(entry => {
            entry.changes.forEach(item => {
                tableHTML += `<tr>
                    <td>${entry.timestamp}</td>
                    <td>${item.id}</td>
                    <td>${item.batch || item.id.slice(0, item.id.length - item.code.length)}</td>
                    <td>${item.code}</td>
                    <td>${item.delta}</td>
                </tr>`;
            });
        });

        tableHTML += "</table>";
        document.getElementById("historyList").innerHTML = tableHTML;
    };
}

function deleteDB() {
	let deleteRequest = indexedDB.deleteDatabase("InventoryDB");
        deleteRequest.onsuccess = function () {
                console.log("✅ Database InventoryDB đã được xóa thành công.");
		let request = indexedDB.open("InventoryDB", 1);
		request.onupgradeneeded = function (event) {
			let db = event.target.result;
			let store = db.createObjectStore("inventory", { keyPath: "id" });
			store.createIndex("codeIndex", "code");
		};
		request.onsuccess = function (event) {
			db = event.target.result;
                        console.log("✅ Database InventoryDB đã được tạo lại.");
		};
	};
	deleteRequest.onerror = function () {
		console.error("❌ Lỗi khi xóa database.");
	};
}
function copyTableData(id) {
	let table = document.querySelector(id);
	let rows = Array.from(table.querySelectorAll("tr:not(.hdd)"));
	let copiedText = "";
	rows.forEach((row, index) => {
		let cells = row.querySelectorAll("td");
		if (cells.length >= 5) {
			copiedText += `${cells[0].innerText}\t${cells[1].innerText}\t${cells[2].innerText}\t${cells[3].innerText}\t${cells[4].innerText}\n`;
		}
	});
	navigator.clipboard.writeText(copiedText).then(() => {
	}).catch(err => {
		console.error("❌ Lỗi sao chép dữ liệu", err);
	});
}
function copyUpdate(id) {
	copyTableData(id);
	confirmReduceStock();
	if (id == '#table2') {
		document.getElementById("copyUpdateFile").disabled = true;
	}else{
		document.getElementById("copyUpdate").disabled = true;
	}
}
function pasteClipboard() {
	navigator.clipboard.readText().then(text => {
		document.getElementById("reduceStockInput").value = text;
		reduceStock();
	}).catch(err => {
		console.error(err);
	});
}
document.getElementById("reduceStockInput").addEventListener("blur", reduceStock);
document.getElementById("reduceStockInput").addEventListener("change", function () {
	document.getElementById("copyUpdate").disabled = false;
});
function TaoCode() {
	let code = document.getElementById("txtcode").value.trim();
	let start = parseFloat(document.getElementById("txtstart").value);
	let end = parseFloat(document.getElementById("txtend").value);
	let step = parseFloat(document.getElementById("txtstep").value);
	let prefix = document.getElementById("txtprefix").value.trim();
	if (!code || isNaN(start) || isNaN(end) || isNaN(step) || step <= 0) {
		alert("⚠️ Vui lòng nhập đúng giá trị!");
		return;
	}
	let results = [];
	for (let i = start; i <= end; i += step) {
		results.push(code + i + prefix);
	}
	document.getElementById("outtaocode").value = results.join("\n");
}
function deleteZeroInventory() {
	let tx = db.transaction("inventory", "readwrite");
	let store = tx.objectStore("inventory");
	let getAllRequest = store.getAll();
	getAllRequest.onsuccess = function () {
		let data = getAllRequest.result;
		let deletedCount = 0;
		data.forEach(item => {
			if (item.inventory === 0) {
				store.delete(item.id);
				deletedCount++;
			}
		});
		alert(`🧹 Đã xóa ${deletedCount} dòng có tồn = 0.`);
	};
	getAllRequest.onerror = function () {
		console.error("❌ Lỗi khi truy cập dữ liệu tồn kho.");
	};
}
let intervalId = null; // Biến toàn cục để kiểm soát bộ đếm

function napDuLieu() {
    return new Promise((resolve, reject) => {
        const oldScript = document.getElementById("duLieuScript");
        if (oldScript) oldScript.remove();

        if (intervalId) {
            clearInterval(intervalId);
            intervalId = null;
        }

        window.duLieu = null;
        window.TienDo = null;
        window.ThoiGianNap = null;

        const script = document.createElement("script");
        script.id = "duLieuScript";
        script.src = "input.js?t=" + new Date().getTime();

        script.onload = () => {
            const statusSpan = document.getElementById("LoadStatus");

            let napTime = new Date(window.ThoiGianNap);
            if (isNaN(napTime)) {
                if (statusSpan) statusSpan.textContent = "❌ Thời gian nạp không hợp lệ!";
                return reject("Thời gian nạp không hợp lệ");
            }

            if (statusSpan) {
                const updateStatus = () => {
                    const secondsAgo = Math.floor((Date.now() - napTime.getTime()) / 1000);
                    statusSpan.textContent = `${window.TienDo || "XXX"} ${secondsAgo} s`;
                };
                updateStatus();
                intervalId = setInterval(updateStatus, 1000);
            }

            // ✅ Chờ đến khi window.duLieu thực sự có dữ liệu
            const waitForData = setInterval(() => {
                if (Array.isArray(window.duLieu)) {
                    clearInterval(waitForData);
                    resolve(); // Dữ liệu đã sẵn sàng
                }
            }, 50);
        };

        script.onerror = () => {
            const statusSpan = document.getElementById("LoadStatus");
            if (statusSpan) {
                statusSpan.textContent = "❌ Lỗi khi nạp dữ liệu!";
            }
            reject("Lỗi khi nạp script");
        };

        document.head.appendChild(script);
    });
}


// Nạp dữ liệu khi lần đầu mở trang
// document.addEventListener("DOMContentLoaded", napDuLieu);

// Khi quay lại tab — tự nạp lại dữ liệu
document.addEventListener("visibilitychange", function () {
	if (document.visibilityState === "visible") {
		napDuLieu();
	}
});


async function reduceStockByLineChunks(n) {
	await napDuLieu();
    // Kiểm tra dữ liệu đầu vào
    if (!Array.isArray(duLieu) || duLieu.length === 0) {
        alert("❌ Dữ liệu chưa được nạp hoặc không hợp lệ.");
        return;
    }

    // Kiểm tra các cột bắt buộc
    const requiredColumns = ["Material code", "Unit", "Consumption", "ART"];
    const firstRow = duLieu[0];
    const hasAllColumns = requiredColumns.every(col => col in firstRow);
    if (!hasAllColumns) {
        alert("❌ Dữ liệu thiếu cột bắt buộc: Material code, Unit, Consumption, ART.");
        return;
    }

    let danhSach = duLieu.map(row => ({ ...row, used: false }));
    resetPendingUpdates();
    let grouped = {}; // key = code|batch

    function handleNextBatch() {
        let batch = danhSach.filter(row => !row.used).slice(0, n);
        if (batch.length === 0) {
            renderGroupedTable();
            document.getElementById("copyUpdateFile").disabled = false;
            return;
        }

        let pending = batch.length;

        batch.forEach(row => {
            row.used = true;
            let code = row["Material code"].trim().replace(".0", "").replace(".00", "").replace(".50", ".5");
            let unit = row["Unit"].trim();
            let quantity = parseFloat(row["Consumption"]);
            let notePrefix = ` ${row["ART"]}`;

            let tx = db.transaction("inventory", "readonly");
            let index = tx.objectStore("inventory").index("codeIndex");
            let req = index.getAll(code);

            req.onsuccess = function () {
                let batches = req.result.map(item => {
                    let deducted = pendingTotals[item.id] || 0;
                    let available = item.inventory - deducted;
                    return { ...item, available: available > 0 ? available : 0 };
                }).filter(i => i.available > 0)
                  .sort((a, b) => a.available - b.available);

                let remaining = quantity;

                for (let item of batches) {
                    if (remaining <= 0) break;

                    let trutam = Math.min(item.available, remaining);
                    if (trutam <= 0) {
                        continue;
                    }
                    addPendingUpdate({
                        id: item.id,
                        code: item.code,
                        batch: item.batch,
                        unit: item.unit,
                        delta: trutam
                    });
                    remaining -= trutam;

                    // Gom nhóm theo code + batch
                    let key = code + "|" + item.batch;
                    if (!grouped[key]) {
                        grouped[key] = {
                            code, unit, batch: item.batch,
                            quantity: 0,
                            note: []
                        };
                    }
                    grouped[key].quantity += trutam;
                    grouped[key].note.push(`${notePrefix} ${trutam}`);
                }

                // Nếu thiếu tồn
                if (remaining > 0) {
                    let key = `LACK|${code}`;
                    grouped[key] = {
                        code,
                        unit: "-",
                        batch: "-",
                        quantity: remaining,
                        note: ["⚠️ Thiếu tồn kho"],
                        space: "-"
                    };
                }

                pending--;
                if (pending === 0) setTimeout(handleNextBatch, 0);
            };
        });

    }

    function renderGroupedTable() {
        let tableHTML = `
            <table border='1' id='table2'>
                <tr>
                    <th>Code</th><th>Unit</th><th>Quantity</th><th>Batch</th><th>Space</th><th>Note</th>
                </tr>`;
        for (let key in grouped) {
            let g = grouped[key];
            tableHTML += `
                <tr${key.startsWith("LACK|") ? " class='hdd'" : ""}>
                    <td>${g.code}</td>
                    <td>${g.unit}</td>
                    <td>${g.quantity}</td>
                    <td>${g.batch}</td>
                    <td>${g.space || "ALL"}</td>
                    <td>${g.note.join("; ")}</td>
                </tr>`;
        }
        tableHTML += "</table>";
        document.getElementById("reduceStockFromFileReview").innerHTML = tableHTML;
    }

    handleNextBatch();
}

function copyNoteColumn() {
    let table = document.getElementById("table2");
    if (!table) {
        console.warn("❌ Không tìm thấy bảng có id='table2'");
        return;
    }

    let rows = table.querySelectorAll("tr:not(.hdd)");
    let notes = [TienDo + " "];

    rows.forEach((row, index) => {
        // Bỏ hàng tiêu đề
        if (index === 0) return;
        let cells = row.querySelectorAll("td");
        if (cells.length >= 6) {
            let note = cells[5].innerText.trim();
            if (note) notes.push(note);
        }
    });

    let result = notes.join(" \n");
    navigator.clipboard.writeText(result).then(() => {
        console.log("📋 Đã sao chép cột Note!");
    }).catch(err => {
        console.error("❌ Lỗi sao chép", err);
    });
}



document.addEventListener('keydown', function(event) {
	if (event.shiftKey) {
		switch (event.key.toLowerCase()) {
			case 's':
				reduceStockByLineChunks(25);			
				break;
			case 'c':
				copyTableData('#table2');
				break;
			case 'd':
				copyNoteColumn();
				break;
		
			default:
				break;
		}
	}
	
})

function updateInventory(id, number) {
    let tx = db.transaction("inventory", "readwrite");
    let store = tx.objectStore("inventory");

    let request = store.get(id);
    request.onsuccess = function () {
        let data = request.result;
        if (!data) {
            console.warn(`❌ Không tìm thấy dữ liệu với id: ${id}`);
            return;
        }

        if (typeof data.inventory !== "number") {
            console.error(`⚠️ inventory không phải kiểu số: ${data.inventory}`);
            return;
        }

        let newInventory = data.inventory - number;
        if (newInventory < 0) {
            console.warn(`⚠️ inventory âm, đặt về 0`);
            newInventory = 0;
        }

        data.inventory = newInventory;
        store.put(data);
        console.log(`✅ Đã cập nhật inventory cho id ${id}: ${data.inventory}`);
    };

    request.onerror = function () {
        console.error(`❌ Lỗi khi truy vấn id: ${id}`);
    };
}
function deductInventoryFromClipboardTab7() {
    let text = document.getElementById("deductClipboardInput").value;
    let lines = text.split("\n").map(line => line.trim()).filter(line => line);

    let tx = db.transaction("inventory", "readwrite");
    let store = tx.objectStore("inventory");

    let resultLog = [];
    let countSuccess = 0;
    let countFail = 0;

    lines.forEach(line => {
        let [batch, code, qtyStr] = line.replaceAll('\t',' ').split(' ').map(v => v.trim());
        let qty = parseFloat(qtyStr);
		let id = batch+code;

        if (!id || isNaN(qty)) {
            resultLog.push(`⚠️ Dữ liệu không hợp lệ: ${line}`);
            countFail++;
            return;
        }

        let request = store.get(id);
        request.onsuccess = function () {
            let record = request.result;
            if (!record) {
                resultLog.push(`⚠️ Không tìm thấy ID: ${batch} ${code}`);
                countFail++;
                return;
            }

            if (record.inventory < qty) {
                                let deducted = record.inventory;
                                record.inventory = 0;
                                store.put(record);
                                let shortage = qty - deducted;
                                resultLog.push(`✅ Đã trừ ${deducted} khỏi ${batch} ${code} (còn lại: 0${shortage > 0 ? ", thiếu " + shortage : ""})`);
                                countSuccess++;
                return;
            }

            record.inventory -= qty;
            store.put(record);
            resultLog.push(`✅ Đã trừ ${qty} khỏi ${batch} ${code} (còn lại: ${record.inventory})`);
            countSuccess++;
        };

        request.onerror = function () {
            resultLog.push(`❌ Lỗi khi truy vấn ID: ${batch} ${code}`);
            countFail++;
        };
    });

    tx.oncomplete = function () {
        resultLog.push(`\n📌 Tổng kết: ${countSuccess} dòng thành công, ${countFail} dòng lỗi.`);
        document.getElementById("deductClipboardResult").textContent = resultLog.join("\n");
    };
}

function insert(batch, code, unit, qty) {
    let inventory = parseFloat(qty);
    if (!batch || !code || isNaN(inventory)) {
        console.warn(`⚠️ Dữ liệu không hợp lệ: batch=${batch}, code=${code}, qty=${qty}`);
        return;
    }
    if (inventory === 0) {
        console.warn(`⚠️ Bỏ qua inventory = 0: batch=${batch}, code=${code}`);
        return;
    }

    let tx = db.transaction("inventory", "readwrite");
    let store = tx.objectStore("inventory");
    let id = batch + code;

    store.put({ id, batch, code, unit, inventory });

    tx.oncomplete = function () {
        console.log(`✅ Đã thêm thành công: ${id}`);
    };

    tx.onerror = function (event) {
        console.error(`❌ Lỗi khi thêm dữ liệu:`, event.target.error);
    };
}
