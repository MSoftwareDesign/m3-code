cask "m3-code" do
  version "0.1.57"
  sha256 "0dd74ae9537292ab343fd0e57ccadf985e3707483cbea5e90a32c6cde47b8af7"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
