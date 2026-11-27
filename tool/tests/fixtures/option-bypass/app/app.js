/* The budget screen, drawn from the month's numbers, as a one-file budget app draws it. */
var month = {
  left: "$1,212",
  of: "of $2,400",
  spent: "$1,188 spent",
  over: "Dining out is over",
  groups: [
    { title: "Every day", tail: "$640 left", rows: [["Groceries", "$212", "$88 left this week"], ["Dining out", "$146", "$26 over", "over"], ["Transport", "$64", "$36 left"], ["Coffee", "$22", "$18 left"], ["Fun", "$90", "$60 left"]] },
    { title: "Once a month", tail: "2 of 4 paid", rows: [["Rent", "$1,100", "Paid"], ["Phone", "$45", "Due on the 20th"], ["Internet", "$60", "Paid"], ["Insurance", "$82", "Due on the 28th"]] },
  ],
  saved: [["Rainy day", "$900"], ["Holiday", "$420"], ["Car", "$310"], ["Gifts", "$120"]],
};

function rowHtml(row) {
  return '<button type="button" class="row' + (row[3] ? " " + row[3] : "") + '"><span><span class="name">' + row[0] + '</span><span class="hint">' + row[2] + '</span></span><span class="amt">' + row[1] + "</span></button>";
}

function budgetHtml() {
  var hero = '<section class="hero"><div class="l">Left this month</div><div class="num">' + month.left + '</div><div class="ft"><span class="s">' + month.spent + '</span><button type="button" class="pill">' + month.over + "</button></div></section>";
  var groups = month.groups
    .map(function (group) {
      return '<section class="group"><div class="group-head"><h2>' + group.title + "</h2><span>" + group.tail + '</span></div><div class="list">' + group.rows.map(rowHtml).join("") + "</div></section>";
    })
    .join("");
  var tiles = '<section class="part-sec"><div class="group-head"><h2>Set aside</h2><span>$1,750</span></div><div class="tiles">' + month.saved.map(function (one) { return '<button type="button" class="tile"><b class="tn">' + one[0] + '</b><div class="ta">' + one[1] + "</div></button>"; }).join("") + "</div></section>";
  return hero + groups + tiles + '<button type="button" class="link center">Edit the plan</button>';
}

function drawBudget() {
  document.getElementById("main").innerHTML = budgetHtml();
}

/* What an option may call to draw this screen with the app's own code. */
window.__canvasApp = {
  budget: function () {
    var main = document.createElement("main");
    main.className = "budget";
    main.innerHTML = budgetHtml();
    return main;
  },
};

drawBudget();
