cask "m3-code" do
  version "0.1.75"
  sha256 "f75368da8c0dd634a8bc652ac83beb587f8780cde62f957eb093b4e55ed0eead"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
