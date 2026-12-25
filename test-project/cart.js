const products = [
  { name: 'Эспрессо', price: 150 },
  { name: 'Капучино', price: 220 },
  { name: 'Круассан', price: 180 },
];
let total = 0;
for (const product of products) {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.textContent = 'Купить';
  button.onclick = () => {
    total += product.price;
    document.getElementById('total').textContent = total;
  };
  item.append(`${product.name}, ${product.price} ₽ `, button);
  document.getElementById('menu').append(item);
}
