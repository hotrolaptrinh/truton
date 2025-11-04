let db;
let request = indexedDB.open("InventoryDB", 1);
let pendingUpdates = [];
request.onupgradeneeded = function (event) {
	let db = event.target.result;
	let store = db.createObjectStore("inventory", { keyPath: "id" });
	store.createIndex("codeIndex", "code");
	let historyStore = db.createObjectStore("history", { autoIncrement: true });
};
request.onsuccess = function (event) { db = event.target.result; };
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
function showInventory() {
	document.getElementById("inventoryCheckInput").value = document.getElementById("inventoryCheckInput").value
		.replaceAll('\t','');
	let ids = document.getElementById("inventoryCheckInput").value
		.split("\n")
		.map(id => id.trim())
		.filter(id => id);
	let tx = db.transaction("inventory", "readonly");
	let store = tx.objectStore("inventory");
	let request = store.getAll();
	request.onsuccess = function () {
		let data = request.result;
		if (ids.length > 0) {
			data = data.filter(item => ids.includes(item.id));
		}
		let tableHTML = "<table border='1'><tr><th>ID</th><th>Batch</th><th>Code</th><th>Inventory</th><th>Unit</th></tr>";
		data.forEach(item => {
			tableHTML += `<tr><td>${item.id}</td><td>${item.batch}</td><td>${item.code}</td><td>${item.inventory}</td><td>${item.unit}</td></tr>`;
		});
		tableHTML += "</table>";
		document.getElementById("inventoryList").innerHTML = tableHTML;
	};
}
function reduceStock() {
	let text = document.getElementById("reduceStockInput").value;
	text = text.replaceAll(".0","");
	text = text.replace(/ +/g, "\t");
	document.getElementById("reduceStockInput").value = text
	let lines = text.split("\n");
	let tx = db.transaction("inventory", "readonly");
	let store = tx.objectStore("inventory");
	let tableHTML = "<table border='1' id='table1'><tr><th>Code</th><th>Unit</th><th>Quantity</th><th>Batch</th><th>Space</th><th>Note</th></tr>";
	pendingUpdates = [];
	lines.forEach(line => {
		let [code, unit, quantity] = line.split("\t").map(value => value.trim());
		quantity = parseFloat(quantity);
		let index = store.index("codeIndex");
		let request = index.getAll(code);
		request.onsuccess = function () {
			let batches = request.result
				.filter(item => item.inventory > 0)
				.sort((a, b) => a.inventory - b.inventory);
			let notEnoughStock = false;
			for (let item of batches) {
				if (quantity <= 0) break;
				let tru_kho = Math.min(item.inventory, quantity);
				item.inventory -= tru_kho;
				quantity = (quantity - tru_kho).toFixed(1);
				pendingUpdates.push(item);
				tableHTML += `<tr><td>${item.code}</td><td>${item.unit}</td><td>${tru_kho}</td><td>${item.batch}</td><td>ALL</td><td></td></tr>`;
			}
			if (quantity > 0) {
				notEnoughStock = true;
				tableHTML += `<tr class="hdd"><td>${code}</td><td>-</td><td>${quantity}</td><td>-</td><td>-</td><td>⚠️ còn thiếu ${quantity}.</td></tr>`;
			}
			document.getElementById("reduceStockReview").innerHTML = tableHTML;
		};
	});
}
function confirmReduceStock() {
	let tx = db.transaction(["inventory", "history"], "readwrite");
	let inventoryStore = tx.objectStore("inventory");
	let historyStore = tx.objectStore("history");
	pendingUpdates.forEach(item => inventoryStore.put(item));
	let clearRequest = historyStore.clear();
	clearRequest.onsuccess = function () {
		console.log("✅ Lịch sử đã được xóa trước khi cập nhật mới.");
		historyStore.add({
			timestamp: new Date().toLocaleString(),
			changes: pendingUpdates.map(item => ({ id: item.id, quantity: item.inventory }))
		});
	};
	clearRequest.onerror = function () {
		console.error("❌ Lỗi khi xóa lịch sử.");
	};
}
function undoUpdate() {
	let tx = db.transaction("history", "readonly");
	let historyStore = tx.objectStore("history");
	let request = historyStore.getAll();
	request.onsuccess = function () {
		let data = request.result;
		if (data.length === 0) {
			alert("⚠️ Không có lịch sử để hoàn tác!");
			return;
		}
		let lastHistoryEntry = data[data.length - 1];
		let tx = db.transaction("inventory", "readwrite");
		let inventoryStore = tx.objectStore("inventory");
		lastHistoryEntry.changes.forEach(change => {
			let request = inventoryStore.get(change.id);
			
			request.onsuccess = function () {
				let item = request.result;
				item.inventory += change.quantity;
				inventoryStore.put(item);
			};
		});
		alert("🔄 Đã hoàn tác cập nhật!");
	};
}

function showHistory() {
    let tx = db.transaction("history", "readonly");
    let historyStore = tx.objectStore("history");
    let request = historyStore.getAll();

    request.onsuccess = function () {
        let data = request.result.slice(-10); // Lấy 10 bản ghi cuối
        let tableHTML = "<table border='1'><tr><th>Thời gian</th><th>ID</th><th>Batch</th><th>Code</th><th>Số lượng tồn còn lại</th></tr>";

        data.forEach(entry => {
            entry.changes.forEach(item => {
                tableHTML += `<tr>
                    <td>${entry.timestamp}</td>
                    <td>${item.id}</td>
                    <td>${item.id.slice(0, item.id.length - item.code.length)}</td>
                    <td>${item.code}</td>
                    <td>${item.quantity}</td>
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
		console.log("✅ Database InventoryDB2 đã được xóa thành công.");
		let request = indexedDB.open("InventoryDB", 1);
		request.onupgradeneeded = function (event) {
			let db = event.target.result;
			let store = db.createObjectStore("inventory", { keyPath: "id" });
			store.createIndex("codeIndex", "code");
		};
		request.onsuccess = function (event) {
			db = event.target.result;
			console.log("✅ Database InventoryDB2 đã được tạo lại.");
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
    pendingUpdates = [];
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
                    // ✅ Sửa lỗi: lấy bản cập nhật mới nhất nếu có
                    for (let i = pendingUpdates.length - 1; i >= 0; i--) {
                        if (pendingUpdates[i].id === item.id) {
                            return { ...pendingUpdates[i] };
                        }
                    }
                    return { ...item };
                }).filter(i => i.inventory > 0)
                  .sort((a, b) => a.inventory - b.inventory);

                let remaining = quantity;

                for (let item of batches) {
                    if (remaining <= 0) break;

                    let trutam = Math.min(item.inventory, remaining);
                    let updatedItem = { ...item, inventory: item.inventory - trutam };
                    pendingUpdates.push(updatedItem);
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
				record.inventory = 0;
				store.put(record);
				resultLog.push(`✅ Đã trừ ${record.inventory} khỏi ${batch} ${code} (còn lại: ${record.inventory})`);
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
